package salaria

import (
	"context"
	"database/sql"
	"errors"
	"strings"
	"unicode/utf8"

	"connectrpc.com/connect"
	pb "fesmu/contract/fesmu/salaria/v1"
	"github.com/google/uuid"
	"google.golang.org/protobuf/proto"
)

const questionColumns = `q.id,q.period,q.doc,q.version,q.job,q.row_id,q.row_context,q.body,q.created,
 coalesce(q.reply,''),q.replied,u.name,`

func (r request) questionQueueGrant() string {
	return `EXISTS (SELECT 1 FROM ` + r.staffGrants() + ` g
 WHERE g.actor=$1 AND g.unit=q.unit AND g.permission='payslip_question')`
}

type questionRecord struct {
	message pb.PayslipQuestion
	rowID   string
}

type scanner interface {
	Scan(...any) error
}

func scanQuestion(row scanner) (*questionRecord, error) {
	out := new(questionRecord)
	d := &out.message
	var wire []byte
	var created, replied sql.NullTime
	if err := row.Scan(&d.Id, &d.Period, &d.DocumentId, &d.Version, &d.Job, &out.rowID,
		&wire, &d.Text, &created, &d.Reply, &replied, &d.Unit, &d.Owner); err != nil {
		return nil, err
	}
	d.CreatedAt, d.RepliedAt = stamp(created), stamp(replied)
	if wire != nil {
		d.Row = new(pb.Row)
		if err := proto.Unmarshal(wire, d.Row); err != nil {
			return nil, err
		}
	}
	return out, nil
}

func cleanQuestionText(text string) (string, bool) {
	text = strings.TrimSpace(text)
	return text, text != "" && utf8.ValidString(text) && utf8.RuneCountInString(text) <= 2000 &&
		!strings.ContainsRune(text, '\x00')
}

func invalidQuestion() error {
	return connect.NewError(connect.CodeInvalidArgument, errors.New("invalid payslip question"))
}

func (r request) canAnswerQuestions() (bool, error) {
	var allowed bool
	err := r.tx.QueryRowContext(r.ctx, `SELECT EXISTS (SELECT 1 FROM `+r.staffGrants()+` g WHERE actor=$1 AND permission='payslip_question')`,
		r.actor).Scan(&allowed)
	return allowed, err
}

func (r request) questionByKey(key uuid.UUID) (*questionRecord, error) {
	return scanQuestion(r.tx.QueryRowContext(r.ctx, `SELECT `+questionColumns+`''
 FROM payslip_questions q JOIN units u ON u.id=q.unit
 WHERE q.owner=$1 AND q.request_key=$2`, r.actor, key))
}

func assertQuestionRetry(existing *questionRecord, request *pb.PayslipQuestionCreateRequest, body string) error {
	d := &existing.message
	if d.Period != request.Period || d.DocumentId != request.DocumentId || d.Version != request.Version ||
		existing.rowID != request.RowId || d.Text != body {
		return connect.NewError(connect.CodeAlreadyExists, errors.New("submission key already used"))
	}
	return nil
}

// The browser supplies the row identity only. The context is built from the current, owned document.
func questionRow(document *pb.Document, id string) ([]byte, error) {
	if id == "" {
		return nil, nil
	}
	if document.Slip == nil {
		return nil, sql.ErrNoRows
	}
	var row *pb.Row
	for _, group := range [][]*pb.Row{document.Slip.Earnings, document.Slip.Deductions, document.Slip.Payments} {
		for _, candidate := range group {
			if candidate.GetId() == id {
				if row != nil {
					return nil, sql.ErrNoRows
				}
				row = candidate
			}
		}
	}
	if row == nil {
		return nil, sql.ErrNoRows
	}
	return proto.Marshal(&pb.Row{Id: row.Id, Label: row.Label, Part: row.Part, Period: row.Period, Note: row.Note, Amount: row.Amount})
}

func (r request) auditQuestion(id int64, action string) error {
	_, err := r.tx.ExecContext(r.ctx, `INSERT INTO audit(actor,owner,unit,action,doc,version,period)
 SELECT $1,owner,unit,$2,doc,version,period FROM payslip_questions WHERE id=$3`, r.actor, action, id)
	return err
}

func (m *Module) PayslipQuestionCreate(ctx context.Context, in *connect.Request[pb.PayslipQuestionCreateRequest]) (*connect.Response[pb.PayslipQuestion], error) {
	p := in.Msg
	body, valid := cleanQuestionText(p.Text)
	key, parseErr := uuid.Parse(p.RequestKey)
	if !valid || parseErr != nil || key == uuid.Nil || !validPeriod(p.Period) || p.DocumentId == "" || p.Version == 0 ||
		strings.ContainsRune(p.DocumentId, '\x00') || strings.ContainsRune(p.RowId, '\x00') {
		return nil, invalidQuestion()
	}
	return serve(ctx, m, func(r request, out *pb.PayslipQuestion) error {
		existing, err := r.questionByKey(key)
		if err == nil {
			proto.Merge(out, &existing.message)
			return assertQuestionRetry(existing, p, body)
		}
		if err != sql.ErrNoRows {
			return err
		}
		var unit string
		var wire []byte
		err = r.tx.QueryRowContext(r.ctx, `SELECT unit,document FROM current_documents
 WHERE owner=$1 AND period=$2 AND doc=$3 AND version=$4 AND active`,
			r.actor, p.Period, p.DocumentId, p.Version).Scan(&unit, &wire)
		if err != nil {
			return err
		}
		var document pb.Document
		if err := proto.Unmarshal(wire, &document); err != nil {
			return err
		}
		row, err := questionRow(&document, p.RowId)
		if err != nil {
			return err
		}
		var id int64
		err = r.tx.QueryRowContext(r.ctx, `INSERT INTO payslip_questions(owner,request_key,unit,period,doc,version,job,row_id,row_context,body)
 VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) ON CONFLICT (owner,request_key) DO NOTHING RETURNING id`,
			r.actor, key, unit, p.Period, p.DocumentId, p.Version, document.Job, p.RowId, row, body).Scan(&id)
		if err != nil && err != sql.ErrNoRows {
			return err
		}
		if err == nil {
			if err := r.auditQuestion(id, "question_submit"); err != nil {
				return err
			}
		}
		existing, err = r.questionByKey(key)
		if err != nil {
			return err
		}
		proto.Merge(out, &existing.message)
		return assertQuestionRetry(existing, p, body)
	})
}

func fetchQuestions(r request, out *pb.PayslipQuestionsResponse, before int64, queue bool) error {
	if before < 0 {
		return invalidQuestion()
	}
	scope, owner := "q.owner=$1", "''"
	if queue {
		allowed, err := r.canAnswerQuestions()
		if err != nil {
			return err
		}
		if !allowed {
			return denied
		}
		scope, owner = r.questionQueueGrant(), "p.name"
	}
	err := r.rows(`SELECT `+questionColumns+owner+`
 FROM payslip_questions q JOIN units u ON u.id=q.unit JOIN profiles p ON p.id=q.owner
 WHERE `+scope+` AND ($2::bigint=0 OR q.id<$2) ORDER BY q.id DESC LIMIT $3`, func(rows *sql.Rows) error {
		if len(out.Entries) == pageSize {
			out.Next = out.Entries[pageSize-1].Id
			return nil
		}
		entry, err := scanQuestion(rows)
		if err != nil {
			return err
		}
		out.Entries = append(out.Entries, &entry.message)
		return nil
	}, before, pageSize+1)
	if err != nil || !queue || len(out.Entries) == 0 {
		return err
	}
	ids := make([]int64, 0, len(out.Entries))
	for _, entry := range out.Entries {
		ids = append(ids, entry.Id)
	}
	_, err = r.tx.ExecContext(r.ctx, `INSERT INTO audit(actor,owner,unit,action,doc,version,period)
 SELECT $1,owner,unit,'question_read',doc,version,period FROM payslip_questions WHERE id=ANY($2)`, r.actor, ids)
	return err
}

func (m *Module) MyPayslipQuestionsFetch(ctx context.Context, in *connect.Request[pb.LogRequest]) (*connect.Response[pb.PayslipQuestionsResponse], error) {
	return serve(ctx, m, func(r request, out *pb.PayslipQuestionsResponse) error {
		return fetchQuestions(r, out, in.Msg.Before, false)
	})
}

func (m *Module) PayslipQuestionQueueFetch(ctx context.Context, in *connect.Request[pb.LogRequest]) (*connect.Response[pb.PayslipQuestionsResponse], error) {
	return serve(ctx, m, func(r request, out *pb.PayslipQuestionsResponse) error {
		return fetchQuestions(r, out, in.Msg.Before, true)
	})
}

func (m *Module) PayslipQuestionReply(ctx context.Context, in *connect.Request[pb.PayslipQuestionReplyRequest]) (*connect.Response[pb.PayslipQuestion], error) {
	p := in.Msg
	body, valid := cleanQuestionText(p.Text)
	if !valid || p.Id < 1 {
		return nil, invalidQuestion()
	}
	return serve(ctx, m, func(r request, out *pb.PayslipQuestion) error {
		allowed, err := r.canAnswerQuestions()
		if err != nil {
			return err
		}
		if !allowed {
			return denied
		}
		var answered int64
		err = r.tx.QueryRowContext(r.ctx, `UPDATE payslip_questions q
 SET reply=$3,replied=clock_timestamp(),answered_by=$1
 WHERE q.id=$2 AND q.reply IS NULL AND `+r.questionQueueGrant()+` RETURNING q.id`, r.actor, p.Id, body).Scan(&answered)
		if err != nil && err != sql.ErrNoRows {
			return err
		}
		entry, err := scanQuestion(r.tx.QueryRowContext(r.ctx, `SELECT `+questionColumns+`p.name
 FROM payslip_questions q JOIN units u ON u.id=q.unit JOIN profiles p ON p.id=q.owner
 WHERE q.id=$2 AND `+r.questionQueueGrant(), r.actor, p.Id))
		if err != nil {
			return err
		}
		if entry.message.Reply != body {
			return connect.NewError(connect.CodeAlreadyExists, errors.New("question already answered"))
		}
		if answered != 0 {
			if err := r.auditQuestion(answered, "question_reply"); err != nil {
				return err
			}
		}
		proto.Merge(out, &entry.message)
		return nil
	})
}
