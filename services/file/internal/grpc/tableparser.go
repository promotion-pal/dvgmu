package grpc

import (
	"context"
	"crypto/subtle"
	"errors"
	"net/http"
	"strconv"
	"strings"

	"connectrpc.com/connect"
	"dvgmu/file/internal/service/tableparse"
	"dvgmu/file/internal/utils/tableparser"
	servicepb "fesmu/contract/file/service"
	"fesmu/contract/file/service/serviceconnect"
)

const maxTableFileBytes = 20 << 20

type TableParserController struct {
	serviceconnect.UnimplementedTableParserServiceHandler
	parser        *tableparse.Service
	gatewaySecret string
}

func NewTableParserController(parser *tableparse.Service, gatewaySecret string) *TableParserController {
	return &TableParserController{parser: parser, gatewaySecret: gatewaySecret}
}

func (c *TableParserController) ParseTable(_ context.Context, req *connect.Request[servicepb.ParseTableRequest]) (*connect.Response[servicepb.ParseTableResponse], error) {
	if err := c.authorizeAdmin(req.Header()); err != nil {
		return nil, err
	}
	if len(req.Msg.GetContent()) > maxTableFileBytes {
		return nil, connect.NewError(connect.CodeInvalidArgument, tableparser.ErrFileTooLarge)
	}
	fields := make([]tableparser.FieldMapping, 0, len(req.Msg.GetFields()))
	for _, mapping := range req.Msg.GetFields() {
		if mapping == nil {
			return nil, connect.NewError(connect.CodeInvalidArgument, tableparser.ErrInvalidMapping)
		}
		fields = append(fields, tableparser.FieldMapping{Field: mapping.GetField(), Column: mapping.GetColumn()})
	}
	result, err := c.parser.Parse(req.Msg.GetFileName(), req.Msg.GetContent(), req.Msg.GetSheetName(), int(req.Msg.GetFirstRow()), fields)
	if err != nil {
		return nil, connect.NewError(connect.CodeInvalidArgument, err)
	}
	response := &servicepb.ParseTableResponse{SheetName: result.SheetName, Rows: make([]*servicepb.ParsedTableRow, 0, len(result.Rows))}
	for _, row := range result.Rows {
		response.Rows = append(response.Rows, &servicepb.ParsedTableRow{RowNumber: int32(row.Number), Values: row.Values})
	}
	return connect.NewResponse(response), nil
}

func (c *TableParserController) authorizeAdmin(headers http.Header) error {
	if c.gatewaySecret == "" || subtle.ConstantTimeCompare([]byte(headers.Get("X-Gateway-Secret")), []byte(c.gatewaySecret)) != 1 {
		return connect.NewError(connect.CodeUnauthenticated, errors.New("gateway identity required"))
	}
	actor, err := strconv.ParseInt(headers.Get("X-Authenticated-User-ID"), 10, 64)
	if err != nil || actor <= 0 {
		return connect.NewError(connect.CodeUnauthenticated, errors.New("authenticated user_id required"))
	}
	for _, role := range strings.Split(headers.Get("X-Authenticated-Roles"), ",") {
		if strings.TrimSpace(role) == "USER_ROLE_ADMIN" {
			return nil
		}
	}
	return connect.NewError(connect.CodePermissionDenied, errors.New("table parsing is restricted to administrators"))
}
