package fileclient

import (
	"context"
	"fmt"

	"connectrpc.com/connect"
	"dvgmu/test/internal/domain/models"
	fileentity "fesmu/contract/file/entity"
	fileenum "fesmu/contract/file/enum"
	filepb "fesmu/contract/file/service"
	fileconnect "fesmu/contract/file/service/serviceconnect"
	"fesmu/contract/interservice"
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
	interservice.SetInternalServiceToken(request.Header(), c.token)
	response, err := c.client.GenerateTemplateDocumentInternal(ctx, request)
	if err != nil {
		return nil, fmt.Errorf("generate DOCX in Files service: %w", err)
	}
	if response.Msg.GetFile() == nil {
		return nil, fmt.Errorf("Files service returned no document")
	}
	return response.Msg.GetFile(), nil
}

func (c *Client) SaveTestImage(ctx context.Context, ownerID int64, filename string, content []byte) (*fileentity.File, error) {
	if c.token == "" {
		return nil, fmt.Errorf("internal Files service token is not configured")
	}
	request := connect.NewRequest(&filepb.TestImageSaveInternalRequest{OwnerUserId: ownerID, FileName: filename, Content: content})
	interservice.SetInternalServiceToken(request.Header(), c.token)
	response, err := c.client.TestImageSaveInternal(ctx, request)
	if err != nil {
		return nil, fmt.Errorf("save test image in Files: %w", err)
	}
	if response.Msg.GetFile() == nil {
		return nil, fmt.Errorf("Files service returned no image")
	}
	return response.Msg.GetFile(), nil
}

func (c *Client) FetchTestImages(ctx context.Context, ids []int64) ([]models.TestImage, error) {
	if len(ids) == 0 {
		return nil, nil
	}
	if c.token == "" {
		return nil, fmt.Errorf("internal Files service token is not configured")
	}
	request := connect.NewRequest(&filepb.TestImagesFetchInternalRequest{FileIds: ids})
	interservice.SetInternalServiceToken(request.Header(), c.token)
	response, err := c.client.TestImagesFetchInternal(ctx, request)
	if err != nil {
		return nil, fmt.Errorf("fetch test images from Files: %w", err)
	}
	images := make([]models.TestImage, 0, len(response.Msg.GetImages()))
	for _, item := range response.Msg.GetImages() {
		if item != nil {
			images = append(images, models.TestImage{FileID: item.GetFileId(), OwnerUserID: item.GetOwnerUserId(), MIME: item.GetMimeType(), Content: item.GetContent()})
		}
	}
	return images, nil
}
