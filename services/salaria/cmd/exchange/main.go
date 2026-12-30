// One-shot batch exchange for the trusted payroll operator.
package main

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"time"

	"dvgmu/salaria/internal/salaria"
	pb "fesmu/contract/fesmu/salaria/v1"
	"google.golang.org/protobuf/encoding/protojson"
)

type input struct {
	salaria.Event
	Document json.RawMessage
	File     string
}

func run() error {
	if len(os.Args) != 2 {
		return errors.New("provide a batch name and SALARIA_IMPORT_DSN")
	}
	dsn := os.Getenv("SALARIA_IMPORT_DSN")
	reclassify := os.Args[1] == "reclassify-corrections"
	if dsn == "" {
		return errors.New("provide a batch name and SALARIA_IMPORT_DSN")
	}
	db, err := sql.Open("pgx", dsn)
	if err != nil {
		return err
	}
	defer db.Close()
	ctx, cancel := context.WithTimeout(context.Background(), time.Minute)
	defer cancel()
	if reclassify {
		return salaria.ReclassifyCorrections(ctx, db)
	}
	data, err := os.ReadFile("events.json")
	if err != nil {
		return err
	}
	var batches map[string][]json.RawMessage
	if err = json.Unmarshal(data, &batches); err != nil {
		return err
	}
	events, ok := batches[os.Args[1]]
	if !ok {
		return errors.New("unknown scenario")
	}
	// Each event commits independently. A malformed item with an identifiable
	// unit is recorded for that unit. Never guess the scope of an unknown item.
	var failure error
	for _, raw := range events {
		result, err := process(ctx, db, raw)
		if err != nil {
			failure = err
			if ctx.Err() != nil {
				break
			}
			continue
		}
		fmt.Println(result)
	}
	return failure
}

func process(ctx context.Context, db *sql.DB, raw json.RawMessage) (string, error) {
	var item input
	decodeErr := json.Unmarshal(raw, &item)
	e := item.Event
	e.Document = new(pb.Document)
	reject := func(reason string) (string, error) {
		return salaria.RejectInput(ctx, db, e.Unit, e.Document, reason, raw)
	}
	if decodeErr != nil || protojson.Unmarshal(item.Document, e.Document) != nil {
		return reject("invalid")
	}
	if item.File != "" {
		var err error
		e.PDF, err = os.ReadFile(filepath.Base(item.File))
		if err != nil || len(e.PDF) == 0 {
			return reject("pdf_missing")
		}
	}
	result, err := salaria.Apply(ctx, db, e)
	if errors.Is(err, salaria.ErrKeyReused) {
		return reject("key_reused")
	}
	return result, err
}

func main() {
	if run() != nil {
		fmt.Fprintln(os.Stderr, "payroll exchange failed")
		os.Exit(1)
	}
}
