package library

import (
	"context"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"maps"
	"os"
	"slices"
	"testing"
	"time"

	"connectrpc.com/connect"
	"github.com/pressly/goose/v3"
	"gorm.io/driver/postgres"
	"gorm.io/gorm"

	"dvgmu/api"
	"dvgmu/api/internal/auth"
	entity "fesmu/contract/fesmu/entity/v2"
	enum "fesmu/contract/fesmu/enum/v2"
	pb "fesmu/contract/fesmu/service/v2"
	filesentity "fesmu/contract/file/entity"
	filesenum "fesmu/contract/file/enum"
	filespb "fesmu/contract/file/service"
	"fesmu/contract/file/service/serviceconnect"
)

// fakeFiles stores uploads in memory and remembers each one's type.
type fakeFiles struct {
	serviceconnect.UnimplementedFilesServiceHandler
	types []filesenum.FileType
}

func (f *fakeFiles) FileUpload(_ context.Context, req *connect.Request[filespb.FileUploadRequest]) (*connect.Response[filespb.FileUploadResponse], error) {
	f.types = append(f.types, req.Msg.GetType())
	return connect.NewResponse(&filespb.FileUploadResponse{Success: true, File: &filesentity.File{
		Id: int64(100 + len(f.types)), FileName: req.Msg.GetFileName(), FileSize: int64(len(req.Msg.GetContent())), MimeType: "application/pdf",
	}}), nil
}

func (f *fakeFiles) FileGenerate(context.Context, *connect.Request[filespb.FileGenerateRequest]) (*connect.Response[filespb.FileGenerateResponse], error) {
	return nil, connect.NewError(connect.CodeUnimplemented, nil)
}

func (f *fakeFiles) FileDownload(context.Context, *connect.Request[filespb.FileDownloadRequest]) (*connect.ServerStreamForClient[filespb.FileDownloadResponse], error) {
	return nil, connect.NewError(connect.CodeUnimplemented, nil)
}

// newTestService runs the library migrations in an isolated schema of the database given by
// LIBRARY_TEST_DSN, e.g. a throwaway container:
//
//	docker run --rm -d -p 55433:5432 -e POSTGRES_PASSWORD=pass postgres:17
//	LIBRARY_TEST_DSN="host=localhost port=55433 user=postgres password=pass dbname=postgres sslmode=disable" go test ./internal/modules/library/
func newTestService(t *testing.T) (*Service, *fakeFiles) {
	dsn := os.Getenv("LIBRARY_TEST_DSN")
	if dsn == "" {
		t.Skip("LIBRARY_TEST_DSN is not set")
	}
	db, err := gorm.Open(postgres.Open(dsn), &gorm.Config{})
	if err != nil {
		t.Fatal(err)
	}
	sqlDB, err := db.DB()
	if err != nil {
		t.Fatal(err)
	}
	sqlDB.SetMaxOpenConns(1)
	t.Cleanup(func() { sqlDB.Close() })
	schema := fmt.Sprintf("library_test_%d", time.Now().UnixNano())
	if _, err := sqlDB.Exec("CREATE SCHEMA " + schema); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		if _, err := sqlDB.Exec("DROP SCHEMA " + schema + " CASCADE"); err != nil {
			t.Error(err)
		}
	})
	if _, err := sqlDB.Exec("SET search_path TO " + schema); err != nil {
		t.Fatal(err)
	}
	goose.SetBaseFS(api.MigrationsFS)
	defer goose.SetBaseFS(nil)
	if err := goose.SetDialect("postgres"); err != nil {
		t.Fatal(err)
	}
	if err := goose.Up(sqlDB, "migrations/library"); err != nil {
		t.Fatal(err)
	}
	files := &fakeFiles{}
	return newService(slog.New(slog.NewTextHandler(io.Discard, nil)), &storage{db: db}, files), files
}

func as(perms ...string) context.Context {
	return auth.WithUser(context.Background(), &auth.User{UUID: "u-" + perms[0], Username: perms[0], Permissions: perms[1:]})
}

func TestLibraryEndToEnd(t *testing.T) {
	s, files := newTestService(t)
	must := func(err error) {
		t.Helper()
		if err != nil {
			t.Fatal(err)
		}
	}
	librarian := as("librarian", "library.post")
	teacher := as("teacher", "manuals.post")
	student := as("student")
	anonymous := context.Background()

	seeded, err := s.Manuals(teacher, "", "")
	must(err)
	published := make(map[int64]enum.ManualStatus)
	for _, manual := range seeded {
		if manual.Status == enum.ManualStatus_MANUAL_STATUS_PUBLISHED {
			published[manual.Id] = manual.Status
		}
	}
	checkReaders := func() {
		t.Helper()
		for name, ctx := range map[string]context.Context{"student": student, "anonymous": anonymous} {
			list, err := s.Manuals(ctx, "", "")
			must(err)
			got := make(map[int64]enum.ManualStatus, len(list))
			for _, m := range list {
				got[m.Id] = m.Status
				if m.DraftChanged {
					t.Errorf("%s sees the draft marker on manual %d", name, m.Id)
				}
			}
			if len(list) != len(published) || !maps.Equal(got, published) {
				t.Fatalf("%s sees manuals %v, want %v", name, got, published)
			}
		}
	}
	checkReaders()
	originalDisciplines, err := s.Disciplines(student)
	must(err)

	// The catalog: only library.post adds; the file goes to library/books.
	book := &pb.LibraryItemInput{Kind: enum.LibraryItemKind_LIBRARY_ITEM_KIND_FILE, Title: "Анатомия человека", Discipline: "Анатомия"}
	if _, err := s.ItemCreate(student, book, "a.pdf", []byte("%PDF")); !errors.Is(err, ErrForbidden) {
		t.Fatalf("student adds a book: %v", err)
	}
	if _, err := s.ItemCreate(librarian, book, "a.exe", []byte("MZ")); !errors.Is(err, ErrInvalid) {
		t.Fatalf("exe accepted: %v", err)
	}
	bookID, err := s.ItemCreate(librarian, book, "a.pdf", []byte("%PDF"))
	must(err)
	if files.types[0] != filesenum.FileType_FILE_TYPE_LIBRARY_BOOK {
		t.Errorf("book stored as %v", files.types[0])
	}
	items, err := s.Items(student, "анатом", "")
	must(err)
	if len(items) != 1 || items[0].GetFile().GetName() != "a.pdf" {
		t.Fatalf("search: %v", items)
	}

	// A manual becomes visible to readers only after publication.
	id, err := s.ManualCreate(teacher, &pb.ManualInput{Discipline: "Анатомия", Title: "Остеология", Course: 1})
	must(err)
	figure, err := s.FileUpload(teacher, "scheme.png", []byte("png"))
	must(err)
	if files.types[1] != filesenum.FileType_FILE_TYPE_LIBRARY_MANUAL {
		t.Errorf("manual file stored as %v", files.types[1])
	}
	sections := []*entity.ManualSection{{Id: "s1", Title: "Кости черепа", Blocks: []*entity.ManualBlock{
		text("b1", "Череп состоит из **23** костей."),
		{Id: "b2", Body: &entity.ManualBlock_Figure{Figure: &entity.ManualFigureBlock{File: &entity.LibraryFile{Id: figure.GetId(), Name: "подмена.exe"}}}},
		{Id: "b3", Body: &entity.ManualBlock_Literature{Literature: &entity.ManualLiteratureBlock{ItemIds: []int64{bookID}}}},
	}}}
	in := &pb.ManualInput{Discipline: "Анатомия", Title: "Остеология", Course: 1}
	must(s.ManualUpdate(teacher, id, in, sections))

	checkEditor := func(status enum.ManualStatus, changed bool) {
		t.Helper()
		list, err := s.Manuals(teacher, "", "")
		must(err)
		i := slices.IndexFunc(list, func(m *entity.Manual) bool { return m.Id == id })
		if i == -1 || list[i].Status != status || list[i].DraftChanged != changed {
			t.Fatalf("manual %d: want status %v, draft changed %t", id, status, changed)
		}
	}
	checkEditor(enum.ManualStatus_MANUAL_STATUS_DRAFT, true)
	checkReaders()
	if _, _, err := s.Manual(student, id, false); !errors.Is(err, ErrNotFound) {
		t.Fatalf("student opens a draft: %v", err)
	}
	if _, _, err := s.Manual(student, id, true); !errors.Is(err, ErrForbidden) {
		t.Fatalf("student asks for the draft: %v", err)
	}

	must(s.ManualPublish(teacher, id))
	published[id] = enum.ManualStatus_MANUAL_STATUS_PUBLISHED
	checkEditor(enum.ManualStatus_MANUAL_STATUS_PUBLISHED, false)
	checkReaders()
	m, literature, err := s.Manual(student, id, false)
	must(err)
	if len(m.GetSections()) != 1 || len(literature) != 1 || literature[0].GetId() != bookID {
		t.Fatalf("published: %v %v", m, literature)
	}
	if name := m.GetSections()[0].GetBlocks()[1].GetFigure().GetFile().GetName(); name != "scheme.png" {
		t.Errorf("figure file name %q, want the stored one", name)
	}

	// Without a sign-in (the /manuals page): published manuals and their
	// figures, but not the catalog's files. The fake files service cannot
	// download, so a passed check ends in ErrFiles, a refused one in
	// Unauthenticated.
	if _, _, err := s.Manual(anonymous, id, false); err != nil {
		t.Fatalf("anonymous reads a published manual: %v", err)
	}
	if _, _, err := s.FileFetch(anonymous, figure.GetId()); !errors.Is(err, ErrFiles) {
		t.Fatalf("anonymous fetches a published figure: %v", err)
	}
	if _, _, err := s.FileFetch(anonymous, items[0].GetFile().GetId()); connect.CodeOf(err) != connect.CodeUnauthenticated {
		t.Fatalf("anonymous fetches a catalog book: %v", err)
	}

	// Editing after publishing changes only the draft.
	sections[0].Blocks = sections[0].Blocks[:1]
	must(s.ManualUpdate(teacher, id, in, sections))
	m, _, err = s.Manual(student, id, false)
	must(err)
	if len(m.GetSections()[0].GetBlocks()) != 3 {
		t.Errorf("students see the unpublished edit")
	}
	checkEditor(enum.ManualStatus_MANUAL_STATUS_PUBLISHED, true)
	checkReaders()

	// A file the module did not store cannot be put into a manual.
	sections[0].Blocks = append(sections[0].Blocks, &entity.ManualBlock{Id: "b9", Body: &entity.ManualBlock_Attachment{Attachment: &entity.ManualAttachmentBlock{File: &entity.LibraryFile{Id: 999}}}})
	if err := s.ManualUpdate(teacher, id, in, sections); !errors.Is(err, ErrInvalid) {
		t.Fatalf("foreign file accepted: %v", err)
	}
	if _, _, err := s.FileFetch(student, 999); !errors.Is(err, ErrNotFound) {
		t.Fatalf("foreign file handed out: %v", err)
	}

	// Reading positions are per user.
	must(s.ProgressSave(student, enum.ReaderSourceKind_READER_SOURCE_KIND_MANUAL, id, "block:b1", 40))
	must(s.ProgressSave(student, enum.ReaderSourceKind_READER_SOURCE_KIND_MANUAL, id, "block:b2", 150))
	recent, err := s.Progress(student, 0, 0)
	must(err)
	if len(recent) != 1 || recent[0].GetPercent() != 100 || recent[0].GetTitle() != "Остеология" {
		t.Fatalf("progress: %v", recent)
	}
	if other, _ := s.Progress(teacher, 0, 0); len(other) != 0 {
		t.Fatalf("someone else's progress: %v", other)
	}

	must(s.ManualArchive(teacher, id))
	delete(published, id)
	checkEditor(enum.ManualStatus_MANUAL_STATUS_ARCHIVED, true)
	checkReaders()
	if _, _, err := s.Manual(student, id, false); !errors.Is(err, ErrNotFound) {
		t.Errorf("student opens an archived manual: %v", err)
	}
	disciplines, err := s.Disciplines(student)
	must(err)
	expected := append(originalDisciplines, book.Discipline)
	slices.Sort(expected)
	slices.Sort(disciplines)
	if !slices.Equal(disciplines, slices.Compact(expected)) {
		t.Errorf("disciplines %v, want %v", disciplines, expected)
	}
	must(s.ItemDelete(librarian, bookID))
}

func TestManualCardFollowsPublication(t *testing.T) {
	s, _ := newTestService(t)
	editor, student := as("editor", "manuals.post"), as("student")
	must := func(err error) {
		t.Helper()
		if err != nil {
			t.Fatal(err)
		}
	}
	first := &pb.ManualInput{Title: "QA first", Authors: "Author", Course: 1, Discipline: "QA topic"}
	next := &pb.ManualInput{Title: "QA next", Discipline: "QA new topic"}
	id, err := s.ManualCreate(editor, first)
	must(err)
	sections := []*entity.ManualSection{{Id: "s", Title: "Title", Blocks: []*entity.ManualBlock{text("a", "Body")}}}
	must(s.ManualUpdate(editor, id, first, sections))
	must(s.ManualPublish(editor, id))
	must(s.ProgressSave(student, enum.ReaderSourceKind_READER_SOURCE_KIND_MANUAL, id, "block:a", 50))
	check := func(ctx context.Context, draft bool, want *pb.ManualInput, changed bool) {
		t.Helper()
		m, _, err := s.Manual(ctx, id, draft)
		must(err)
		list, err := s.Manuals(ctx, want.Discipline, want.Title)
		must(err)
		if len(list) != 1 || list[0].Id != id {
			t.Fatalf("unexpected search for %q: %v", want.Title, list)
		}
		for _, card := range []*entity.Manual{m, list[0]} {
			if card.Title != want.Title || card.Discipline != want.Discipline || card.Authors != want.Authors ||
				card.Course != want.Course || card.DraftChanged != changed {
				t.Fatalf("wrong card: %v", card)
			}
		}
	}
	must(s.ManualUpdate(editor, id, first, sections))
	check(editor, true, first, false)
	must(s.ManualUpdate(editor, id, next, sections))
	check(editor, true, next, true)
	check(student, false, first, false)
	check(context.Background(), false, first, false)
	progress, err := s.Progress(student, 0, 0)
	must(err)
	if len(progress) != 1 || progress[0].Title != first.Title {
		t.Fatalf("wrong reader title: %v", progress)
	}
	names, err := s.Disciplines(student)
	must(err)
	if slices.Contains(names, next.Discipline) {
		t.Fatal("unpublished discipline visible")
	}
	must(s.ManualPublish(editor, id))
	check(student, false, next, false)
	check(editor, true, next, false)
	must(s.ManualArchive(editor, id))
	progress, err = s.Progress(student, 0, 0)
	must(err)
	if len(progress) != 0 {
		t.Fatal("archived manual still offered to reader")
	}
}
