package main

import (
	"fmt"
	"io"
	"os"

	"ariga.io/atlas-provider-gorm/gormschema"
	"dvgmu/test/internal/domain/models"
)

func main() {
	statements, err := gormschema.New("postgres").Load(&models.Test{}, &models.Question{}, &models.Option{}, &models.Session{}, &models.SessionGroup{}, &models.SessionStudent{}, &models.SessionSectionQuota{}, &models.Attempt{}, &models.Answer{})
	if err != nil {
		fmt.Fprintf(os.Stderr, "failed to load GORM schema: %v\n", err)
		os.Exit(1)
	}
	_, _ = io.WriteString(os.Stdout, statements)
}
