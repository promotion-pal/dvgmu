package salaria

import (
	"testing"

	"connectrpc.com/connect"
	pb "fesmu/contract/fesmu/salaria/v1"
	"github.com/google/uuid"
	"google.golang.org/protobuf/proto"
)

func TestPayslipQuestions(t *testing.T) {
	db := database(t)
	m := testModule(db)
	if _, err := db.Exec(`INSERT INTO grants VALUES
 ('00000000-0000-4000-8000-000000000003','payslip_question','nursing'),
 ('00000000-0000-4000-8000-000000000009','payslip_question','it')`); err != nil {
		t.Fatal(err)
	}
	first := publish("A", 1, 6000000)
	first.Document.Slip.Earnings = []*pb.Row{{Id: "base", Label: "Оклад", Amount: proto.Int64(3000000)}}
	accept(t, db, first, "published")
	second := publish("B", 1, 2115055)
	second.Assignment, second.Unit = "second", "it"
	accept(t, db, second, "published")
	params := &pb.PayslipQuestionCreateRequest{
		Period: "2026-11", DocumentId: "A", Version: 1, RowId: "base", Text: " Уточните оклад. ", RequestKey: uuid.NewString(),
	}
	_, err := m.PayslipQuestionCreate(profile(2), connect.NewRequest(params))
	code(t, err, connect.CodeNotFound)
	_, err = m.PayslipQuestionCreate(profile(5), connect.NewRequest(params))
	code(t, err, connect.CodePermissionDenied)
	for _, bad := range []struct {
		row  string
		text string
		code connect.Code
	}{{"missing", params.Text, connect.CodeNotFound}, {"base", "  ", connect.CodeInvalidArgument}} {
		copy := proto.CloneOf(params)
		copy.RowId, copy.Text = bad.row, bad.text
		_, err := m.PayslipQuestionCreate(profile(1), connect.NewRequest(copy))
		code(t, err, bad.code)
	}
	created, err := m.PayslipQuestionCreate(profile(1), connect.NewRequest(params))
	if err != nil || created.Msg.GetId() == 0 || created.Msg.GetText() != "Уточните оклад." ||
		created.Msg.GetRow().GetLabel() != "Оклад" || created.Msg.GetRow().GetAmount() != 3000000 {
		t.Fatalf("question missing original context: %v, %v", created, err)
	}

	correction := publish("A", 2, 6500000)
	correction.Document.Slip.Earnings = []*pb.Row{{Id: "base", Label: "Исправленный оклад"}}
	accept(t, db, correction, "corrected")
	retry, err := m.PayslipQuestionCreate(profile(1), connect.NewRequest(params))
	if err != nil || !proto.Equal(retry.Msg, created.Msg) {
		t.Fatalf("retry changed the saved question: %v, %v", retry, err)
	}
	stale := proto.CloneOf(params)
	stale.RequestKey = uuid.NewString()
	_, err = m.PayslipQuestionCreate(profile(1), connect.NewRequest(stale))
	code(t, err, connect.CodeNotFound)
	secondParams := &pb.PayslipQuestionCreateRequest{
		Period: "2026-11", DocumentId: "B", Version: 1, Text: "Вопрос по ИТ", RequestKey: uuid.NewString(),
	}
	if _, err := m.PayslipQuestionCreate(profile(1), connect.NewRequest(secondParams)); err != nil {
		t.Fatal(err)
	}
	empty := connect.NewRequest(&pb.LogRequest{})
	foreign, err := m.MyPayslipQuestionsFetch(profile(2), empty)
	if err != nil || len(foreign.Msg.Entries) != 0 {
		t.Fatalf("foreign question leaked: %v, %v", foreign, err)
	}
	for _, id := range []int{1, 4, 5, 6, 8} {
		_, err := m.PayslipQuestionQueueFetch(profile(id), empty)
		code(t, err, connect.CodePermissionDenied)
	}
	queue, err := m.PayslipQuestionQueueFetch(profile(3), empty)
	if err != nil || len(queue.Msg.Entries) != 1 || queue.Msg.Entries[0].Id != created.Msg.Id || queue.Msg.Entries[0].Owner == "" {
		t.Fatalf("wrong departmental queue: %v, %v", queue, err)
	}
	reply := &pb.PayslipQuestionReplyRequest{Id: created.Msg.Id, Text: "Проверили начисления."}
	for _, id := range []int{1, 4, 5} {
		_, err := m.PayslipQuestionReply(profile(id), connect.NewRequest(reply))
		code(t, err, connect.CodePermissionDenied)
	}
	_, err = m.PayslipQuestionReply(profile(9), connect.NewRequest(reply))
	code(t, err, connect.CodeNotFound)
	answered, err := m.PayslipQuestionReply(profile(3), connect.NewRequest(reply))
	if err != nil || answered.Msg.GetReply() != reply.Text || answered.Msg.GetRepliedAt() == "" {
		t.Fatalf("answer was not saved: %v, %v", answered, err)
	}
	replay, err := m.PayslipQuestionReply(profile(3), connect.NewRequest(reply))
	if err != nil || !proto.Equal(answered.Msg, replay.Msg) {
		t.Fatalf("answer replay changed state: %v, %v", replay, err)
	}
	reply.Text = "Другой ответ"
	_, err = m.PayslipQuestionReply(profile(3), connect.NewRequest(reply))
	code(t, err, connect.CodeAlreadyExists)
	mine, err := m.MyPayslipQuestionsFetch(profile(1), empty)
	if err != nil || len(mine.Msg.Entries) != 2 || mine.Msg.Entries[1].GetReply() != "Проверили начисления." ||
		mine.Msg.Entries[1].GetVersion() != 1 || mine.Msg.Entries[1].GetRow().GetLabel() != "Оклад" {
		t.Fatalf("employee history lost the original version or answer: %v, %v", mine, err)
	}
	var audited int
	err = db.QueryRow("SELECT count(*) FROM audit WHERE doc='A' AND action IN ('question_submit','question_read','question_reply')").Scan(&audited)
	if err != nil || audited != 3 {
		t.Fatalf("missing audit or duplicated write: %d, %v", audited, err)
	}
}
