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
)

func renderDocument(ctx context.Context, doc *files.RenderDocumentRequest) ([]byte, error) {
	url, token := os.Getenv("PACKAGE_FILES"), os.Getenv("DOCUMENT_RENDER_TOKEN")
	unavailable := connect.NewError(connect.CodeUnavailable, errors.New("сервис формирования документов недоступен"))
	if url == "" || token == "" {
		return nil, unavailable
	}
	client := fileconnect.NewFilesServiceClient(&http.Client{Timeout: 15 * time.Second}, url)
	req := connect.NewRequest(doc)
	req.Header().Set("Authorization", "Bearer "+token)
	resp, err := client.RenderDocument(ctx, req)
	if connect.CodeOf(err) == connect.CodeInvalidArgument {
		return nil, err
	}
	if err != nil || (!doc.ValidateOnly && !bytes.HasPrefix(resp.Msg.Content, []byte("%PDF-"))) {
		return nil, unavailable
	}
	return resp.Msg.Content, nil
}
