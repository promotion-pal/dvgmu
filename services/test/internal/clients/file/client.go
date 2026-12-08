package fileclient

import (
	"connectrpc.com/connect"
	"context"
	fileentity "fesmu/contract/file/entity"
	fileenum "fesmu/contract/file/enum"
	filepb "fesmu/contract/file/service"
	fileconnect "fesmu/contract/file/service/serviceconnect"
	"fmt"
)

type Client struct {
	client fileconnect.FileServiceClient
	token  string
}

func New(client fileconnect.FileServiceClient, token string) *Client {
	return &Client{client: client, token: token}
}
func (c *Client) GenerateTemplateDocument(ctx context.Context, userID int64, kind fileenum.DocumentType, fields map[string]string, tables map[string][][]string) (*fileentity.File, error) {
	if c.token == "" {
		return nil, fmt.Errorf("internal Files service token is not configured")
	}
	templateRows := make([]*filepb.TemplateDocumentRow, 0)
	for section, rows := range tables {
		for _, cells := range rows {
			templateRows = append(templateRows, &filepb.TemplateDocumentRow{Cells: cells, Section: section})
		}
	}
	request := connect.NewRequest(&filepb.GenerateTemplateDocumentInternalRequest{UserId: userID, Type: kind, Fields: fields, Rows: templateRows})
	request.Header().Set("X-Internal-Service-Token", c.token)
	response, err := c.client.GenerateTemplateDocumentInternal(ctx, request)
	if err != nil {
		return nil, fmt.Errorf("generate DOCX in Files service: %w", err)
	}
	if response.Msg.GetFile() == nil {
		return nil, fmt.Errorf("Files service returned no document")
	}
	return response.Msg.GetFile(), nil
}
