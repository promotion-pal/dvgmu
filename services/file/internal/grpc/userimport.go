package grpc

import (
	"context"
	"crypto/subtle"
	"errors"
	"net/http"
	"strconv"
	"strings"

	"connectrpc.com/connect"
	"dvgmu/file/internal/service/userimport"
	"dvgmu/file/internal/utils/tableparser"
	servicepb "fesmu/contract/file/service"
	"fesmu/contract/file/service/serviceconnect"
)

type UserImportController struct {
	serviceconnect.UnimplementedUserImportServiceHandler
	service       *userimport.Service
	gatewaySecret string
}

func NewUserImportController(service *userimport.Service, gatewaySecret string) *UserImportController {
	return &UserImportController{service: service, gatewaySecret: gatewaySecret}
}

func (c *UserImportController) ImportUsers(ctx context.Context, req *connect.Request[servicepb.ImportUsersRequest]) (*connect.Response[servicepb.ImportUsersResponse], error) {
	actorID, err := c.authorizeAdmin(req.Header())
	if err != nil {
		return nil, err
	}
	if len(req.Msg.GetContent()) > 20<<20 {
		return nil, connect.NewError(connect.CodeInvalidArgument, tableparser.ErrFileTooLarge)
	}
	fields := make([]tableparser.FieldMapping, 0, len(req.Msg.GetFields()))
	for _, mapping := range req.Msg.GetFields() {
		if mapping == nil {
			return nil, connect.NewError(connect.CodeInvalidArgument, tableparser.ErrInvalidMapping)
		}
		fields = append(fields, tableparser.FieldMapping{Field: mapping.GetField(), Column: mapping.GetColumn()})
	}
	kind := 0
	switch req.Msg.GetKind() {
	case servicepb.UserImportKind_USER_IMPORT_KIND_STUDENTS:
		kind = userimport.KindStudents
	case servicepb.UserImportKind_USER_IMPORT_KIND_EMPLOYEES:
		kind = userimport.KindEmployees
	default:
		return nil, connect.NewError(connect.CodeInvalidArgument, errors.New("unsupported import kind"))
	}
	result, err := c.service.Import(ctx, actorID, userimport.Request{
		FileName: req.Msg.GetFileName(), Content: req.Msg.GetContent(), SheetName: req.Msg.GetSheetName(),
		FirstRow: int(req.Msg.GetFirstRow()), Kind: kind, Fields: fields,
	})
	if err != nil {
		return nil, connect.NewError(connect.CodeInvalidArgument, err)
	}
	response := &servicepb.ImportUsersResponse{CreatedCount: int32(result.CreatedCount), FailedCount: int32(result.FailedCount), Rows: make([]*servicepb.UserImportRowResult, 0, len(result.Rows))}
	if result.SourceFile != nil {
		response.SourceFile = result.SourceFile.ToProto()
	}
	for _, row := range result.Rows {
		response.Rows = append(response.Rows, &servicepb.UserImportRowResult{RowNumber: int32(row.RowNumber), Success: row.Success, UserId: row.UserID, Message: row.Message})
	}
	return connect.NewResponse(response), nil
}

func (c *UserImportController) authorizeAdmin(headers http.Header) (int64, error) {
	if c.gatewaySecret == "" || subtle.ConstantTimeCompare([]byte(headers.Get("X-Gateway-Secret")), []byte(c.gatewaySecret)) != 1 {
		return 0, connect.NewError(connect.CodeUnauthenticated, errors.New("gateway identity required"))
	}
	actorID, err := strconv.ParseInt(headers.Get("X-Authenticated-User-ID"), 10, 64)
	if err != nil || actorID <= 0 {
		return 0, connect.NewError(connect.CodeUnauthenticated, errors.New("authenticated user_id required"))
	}
	for _, role := range strings.Split(headers.Get("X-Authenticated-Roles"), ",") {
		if strings.TrimSpace(role) == "USER_ROLE_ADMIN" {
			return actorID, nil
		}
	}
	return 0, connect.NewError(connect.CodePermissionDenied, errors.New("user import is restricted to administrators"))
}
