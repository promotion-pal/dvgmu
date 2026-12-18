package service

import (
	"bytes"
	"context"
	"errors"
	"net/http"
	"os"
	"time"

	"connectrpc.com/connect"
	files "fesmu/contract/file/service"
	fileconnect "fesmu/contract/file/service/serviceconnect"
	mdm "fesmu/contract/mdm/entity"
)

var errDocumentRendererUnavailable = connect.NewError(connect.CodeUnavailable, errors.New("сервис формирования документов недоступен"))

func documentFilesClient() (fileconnect.FilesServiceClient, string, error) {
	url, token := os.Getenv("PACKAGE_FILES"), os.Getenv("DOCUMENT_RENDER_TOKEN")
	if url == "" || token == "" {
		return nil, "", errDocumentRendererUnavailable
	}
	return fileconnect.NewFilesServiceClient(&http.Client{Timeout: 15 * time.Second}, url), token, nil
}

func renderDocument(ctx context.Context, doc *files.RenderDocumentRequest) ([]byte, error) {
	client, token, err := documentFilesClient()
	if err != nil {
		return nil, err
	}
	req := connect.NewRequest(doc)
	req.Header().Set("Authorization", "Bearer "+token)
	resp, err := client.RenderDocument(ctx, req)
	if connect.CodeOf(err) == connect.CodeInvalidArgument {
		return nil, err
	}
	if err != nil || (!doc.ValidateOnly && !bytes.HasPrefix(resp.Msg.Content, []byte("%PDF-"))) {
		return nil, errDocumentRendererUnavailable
	}
	return resp.Msg.Content, nil
}

func studyCertificateValues(ctx context.Context, profile *mdm.UserFull) (map[string]string, error) {
	client, token, err := documentFilesClient()
	if err != nil {
		return nil, err
	}
	req := connect.NewRequest(&files.GetStudyCertificateValuesRequest{Profile: profile})
	req.Header().Set("Authorization", "Bearer "+token)
	resp, err := client.GetStudyCertificateValues(ctx, req)
	if connect.CodeOf(err) == connect.CodeInvalidArgument {
		return nil, err
	}
	if err != nil {
		return nil, errDocumentRendererUnavailable
	}
	return resp.Msg.GetValues(), nil
}
