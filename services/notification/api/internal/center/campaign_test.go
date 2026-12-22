package center

import (
	"context"
	"fmt"
	"slices"
	"testing"
	"time"

	"connectrpc.com/connect"
	mdmentity "fesmu/contract/mdm/entity"
	mdmenum "fesmu/contract/mdm/enum"
	mdm "fesmu/contract/mdm/service"
	mdmconnect "fesmu/contract/mdm/service/serviceconnect"
	pb "fesmu/contract/notification/service"
	"google.golang.org/protobuf/proto"
)

const campaignOwner = "a0000000-0000-0000-0000-000000000001"
const campaignOther = "b0000000-0000-0000-0000-000000000002"

type campaignDirectory struct {
	mdmconnect.UserDirectoryServiceClient
	mdmconnect.UserServiceClient
	ids                     []string
	revoked, offline, staff bool
}

func (d *campaignDirectory) UserFetchByUUID(ctx context.Context, r *connect.Request[mdm.UserFetchByUUIDRequest]) (*connect.Response[mdm.UserFetchByUUIDResponse], error) {
	person := &mdmentity.User{Uuid: r.Msg.Uuid, Roles: []mdmenum.UserRole{mdmenum.UserRole_USER_ROLE_ADMIN}, Status: mdmenum.UserStatus_USER_STATUS_ACTIVE}
	if d.staff {
		person.Roles = []mdmenum.UserRole{mdmenum.UserRole_USER_ROLE_STAFF}
	}
	if d.revoked {
		person.Roles = nil
	}
	return connect.NewResponse(&mdm.UserFetchByUUIDResponse{User: person}), nil
}

func (d *campaignDirectory) UserDirectoryFetch(ctx context.Context, r *connect.Request[mdm.UserDirectoryFetchRequest]) (*connect.Response[mdm.UserDirectoryFetchResponse], error) {
	if d.offline {
		return nil, directoryUnavailable(ctx)
	}
	q := r.Msg
	if q.UserStatus != mdmenum.UserStatus_USER_STATUS_ACTIVE {
		return nil, fmt.Errorf("query must specify active accounts")
	}
	out := &mdm.UserDirectoryFetchResponse{ProfileKind: q.ProfileKind}
	for _, id := range d.ids {
		if len(q.UserUuids) > 0 && !slices.Contains(q.UserUuids, id) {
			continue
		}
		out.Users = append(out.Users, &mdm.UserDirectoryEntry{Uuid: id, FullName: "Тестовый пользователь", Students: []*mdm.UserDirectoryStudent{{FacultyCode: 1, Course: 1, Group: "101"}}})
	}
	if int32(len(out.Users)) > q.Limit+q.Offset {
		out.NextOffset = q.Limit + q.Offset
		out.Users = out.Users[q.Offset:out.NextOffset]
	} else {
		out.Users = out.Users[q.Offset:]
	}
	return connect.NewResponse(out), nil
}

func campaignSetup(t *testing.T, n int) (*Center, *campaignDirectory, context.Context) {
	t.Helper()
	dir := &campaignDirectory{}
	for i := 1; i <= n; i++ {
		dir.ids = append(dir.ids, fmt.Sprintf("c0000000-0000-0000-0000-%012d", i))
	}
	c := &Center{db: testDB(t), directory: dir, users: dir}
	return c, dir, withUser(t.Context(), campaignOwner)
}

func campaignDraft(t *testing.T, c *Center, ctx context.Context, ack bool) (*pb.CampaignKey, *pb.Launch) {
	t.Helper()
	draft, err := c.SaveDraft(ctx, connect.NewRequest(&pb.Campaign{
		Content:  &pb.Content{Title: "Собрание", Body: "Встреча в актовом зале", Important: ack, RequireAck: ack},
		Audience: &pb.Audience{Everyone: true}, AuthorUuid: campaignOther, Status: "sent",
	}))
	if err != nil {
		t.Fatal(err)
	}
	if draft.Msg.AuthorUuid != campaignOwner || draft.Msg.Status != "draft" {
		t.Fatal(draft.Msg)
	}
	key := &pb.CampaignKey{Id: draft.Msg.Id, Version: draft.Msg.Version}
	preview, err := c.PreviewCampaign(ctx, connect.NewRequest(key))
	if err != nil {
		t.Fatal(err)
	}
	if preview.Msg.Token == "" || preview.Msg.RecipientCount == 0 || preview.Msg.EmailSubject == "" {
		t.Fatal(preview.Msg)
	}
	return key, &pb.Launch{Id: key.Id, Version: key.Version, Token: preview.Msg.Token}
}

func campaignProcess(t *testing.T, c *Center, ctx context.Context, want bool) {
	t.Helper()
	ok, err := c.processCampaign(ctx)
	if err != nil || ok != want {
		t.Fatalf("processed %t, want %t: %v", ok, want, err)
	}
}

func campaignLaunch(t *testing.T, c *Center, ctx context.Context, input *pb.Launch) {
	t.Helper()
	res, err := c.LaunchCampaign(ctx, connect.NewRequest(input))
	if err != nil {
		t.Fatal(err)
	}
	if res.Msg.Status != "scheduled" || res.Msg.ScheduledAt == 0 {
		t.Fatal(res.Msg)
	}
}

func TestCampaignSnapshotRetryAndAckReport(t *testing.T) {
	c, dir, ctx := campaignSetup(t, 3)
	saved, err := c.SaveDraft(ctx, connect.NewRequest(&pb.Campaign{
		Content:  &pb.Content{Title: "Собрание", Body: "Завтра", Important: true, RequireAck: true},
		Audience: &pb.Audience{Students: []*pb.Facet{{FacultyCode: 1, Group: "101"}}, UserUuids: []string{dir.ids[0]}},
	}))
	if err != nil {
		t.Fatal(err)
	}
	key := &pb.CampaignKey{Id: saved.Msg.Id, Version: saved.Msg.Version}
	preview, err := c.PreviewCampaign(ctx, connect.NewRequest(key))
	if err != nil {
		t.Fatal(err)
	}
	if preview.Msg.RecipientCount != 3 {
		t.Fatalf("overlapping selections: %v", preview.Msg)
	}
	launch := &pb.Launch{Id: key.Id, Version: key.Version, Token: preview.Msg.Token}
	campaignLaunch(t, c, ctx, launch)
	campaignLaunch(t, c, ctx, launch)
	dir.ids[2] = campaignOther
	dir.offline = true
	campaignProcess(t, c, ctx, true)
	campaignProcess(t, c, ctx, false)
	dir.offline = false
	if err = c.db.Exec("UPDATE campaigns SET retry_at=now() WHERE attempts=1").Error; err != nil {
		t.Fatal(err)
	}
	campaignProcess(t, c, ctx, true)
	campaignProcess(t, c, ctx, false)
	if err = c.db.Exec("UPDATE notifications SET read_at=now()").Error; err != nil {
		t.Fatal(err)
	}
	if err = c.db.Exec("UPDATE notifications SET acknowledged_at=now() WHERE recipient_uuid=?", dir.ids[0]).Error; err != nil {
		t.Fatal(err)
	}
	result, err := c.GetReport(ctx, connect.NewRequest(key))
	if err != nil {
		t.Fatal(err)
	}
	r := result.Msg
	if r.Campaign.Status != "sent" || r.Delivery.Published != 2 || r.SkippedCount != 1 || r.Delivery.EmailSkipped != 2 || r.ReadCount != 2 || r.AcknowledgedCount != 1 || len(r.Acknowledgements) != 2 ||
		r.Acknowledgements[0].Person.Uuid != dir.ids[1] || r.Acknowledgements[0].AcknowledgedAt != 0 || r.Acknowledgements[1].Person.Uuid != dir.ids[0] || r.Acknowledgements[1].AcknowledgedAt == 0 {
		t.Fatal(r)
	}
	other := withUser(ctx, campaignOther)
	if _, err = c.GetReport(other, connect.NewRequest(key)); connect.CodeOf(err) != connect.CodeNotFound {
		t.Fatalf("foreign report: %v", err)
	}
	dir.revoked = true
	if _, err = c.GetReport(ctx, connect.NewRequest(key)); connect.CodeOf(err) != connect.CodePermissionDenied {
		t.Fatalf("revoked access: %v", err)
	}
}

func TestCampaignLaunchRejectsStaleDraftEdit(t *testing.T) {
	c, _, ctx := campaignSetup(t, 1)
	key, input := campaignDraft(t, c, ctx, false)
	draft, err := c.GetCampaign(ctx, connect.NewRequest(key))
	if err != nil {
		t.Fatal(err)
	}
	input.ScheduledAt = time.Now().Add(time.Hour).Unix()
	campaignLaunch(t, c, ctx, input)
	draft.Msg.Content.Body = "Изменённый текст"
	for _, status := range []string{"draft", ""} {
		draft.Msg.Status = status
		if _, err := c.SaveDraft(ctx, connect.NewRequest(draft.Msg)); connect.CodeOf(err) != connect.CodeAborted {
			t.Fatalf("editing a stale draft with status %q: %v", status, err)
		}
	}
	scheduled, err := c.GetCampaign(ctx, connect.NewRequest(key))
	if err != nil {
		t.Fatal(err)
	}
	if scheduled.Msg.Status != "scheduled" || scheduled.Msg.ScheduledAt != input.ScheduledAt || scheduled.Msg.RecipientCount != 1 {
		t.Fatal(scheduled.Msg)
	}
}

func TestCampaignConcurrentEditPreviewAndCancellation(t *testing.T) {
	c, _, ctx := campaignSetup(t, 1)
	key, input := campaignDraft(t, c, ctx, false)
	input.ScheduledAt = time.Now().Add(time.Hour).Unix()
	campaignLaunch(t, c, ctx, input)
	campaignProcess(t, c, ctx, false)
	draft, err := c.GetCampaign(ctx, connect.NewRequest(key))
	if err != nil {
		t.Fatal(err)
	}
	draft.Msg.Content.Body = "Изменённый текст"
	edit, err := c.SaveDraft(ctx, connect.NewRequest(draft.Msg))
	if err != nil {
		t.Fatal(err)
	}
	if edit.Msg.Version != key.Version+1 || edit.Msg.Status != "draft" || edit.Msg.ScheduledAt != 0 || edit.Msg.RecipientCount != 0 {
		t.Fatal(edit.Msg)
	}
	if _, err = c.SaveDraft(ctx, connect.NewRequest(draft.Msg)); connect.CodeOf(err) != connect.CodeAborted {
		t.Fatalf("stale edit: %v", err)
	}
	if _, err = c.LaunchCampaign(ctx, connect.NewRequest(input)); connect.CodeOf(err) != connect.CodeAborted {
		t.Fatalf("stale launch: %v", err)
	}
	key.Version, input.Version = edit.Msg.Version, edit.Msg.Version
	if _, err = c.LaunchCampaign(ctx, connect.NewRequest(input)); connect.CodeOf(err) != connect.CodeFailedPrecondition {
		t.Fatalf("stale preview: %v", err)
	}
	preview, err := c.PreviewCampaign(ctx, connect.NewRequest(key))
	if err != nil {
		t.Fatal(err)
	}
	input.Token, input.ScheduledAt = preview.Msg.Token, 0
	campaignLaunch(t, c, ctx, input)
	cancelled, err := c.CancelCampaign(ctx, connect.NewRequest(key))
	if err != nil || cancelled.Msg.Status != "cancelled" {
		t.Fatalf("cancelled: %v, %v", cancelled, err)
	}
	campaignProcess(t, c, ctx, false)
	if _, err = c.LaunchCampaign(ctx, connect.NewRequest(input)); connect.CodeOf(err) != connect.CodeFailedPrecondition {
		t.Fatalf("restart after cancellation: %v", err)
	}
}

func TestCampaignBatchCancellationAndPrivacy(t *testing.T) {
	c, dir, ctx := campaignSetup(t, campaignBatchSize+1)
	key, input := campaignDraft(t, c, ctx, false)
	campaignLaunch(t, c, ctx, input)
	if err := c.db.Exec("INSERT INTO notification_preferences(recipient_uuid,category,email_enabled) VALUES (?,'announcements',true)", dir.ids[0]).Error; err != nil {
		t.Fatal(err)
	}
	campaignProcess(t, c, ctx, true)
	if _, err := c.CancelCampaign(ctx, connect.NewRequest(key)); err != nil {
		t.Fatal(err)
	}
	campaignProcess(t, c, ctx, false)
	result, err := c.GetReport(ctx, connect.NewRequest(key))
	if err != nil {
		t.Fatal(err)
	}
	r := result.Msg
	if r.Campaign.Status != "cancelled" || r.Delivery.Published != campaignBatchSize || r.SkippedCount != 1 || r.Delivery.EmailPending != 0 || len(r.Acknowledgements) != 0 {
		t.Fatal(r)
	}
}

func TestCampaignRevocationBeforeDispatch(t *testing.T) {
	c, dir, ctx := campaignSetup(t, 1)
	key, input := campaignDraft(t, c, ctx, false)
	campaignLaunch(t, c, ctx, input)
	dir.revoked = true
	campaignProcess(t, c, ctx, true)
	campaignProcess(t, c, ctx, false)
	dir.revoked = false
	result, err := c.GetReport(ctx, connect.NewRequest(key))
	if err != nil {
		t.Fatal(err)
	}
	if result.Msg.Campaign.Status != "failed" || result.Msg.Campaign.LastError == "" || result.Msg.Delivery.Published != 0 {
		t.Fatal(result.Msg)
	}
}

func TestCampaignCorrectionAndPagination(t *testing.T) {
	c, _, ctx := campaignSetup(t, 1)
	key, input := campaignDraft(t, c, ctx, true)
	correction := &pb.Campaign{Content: &pb.Content{Title: "Исправление", Body: "Встреча в аудитории"}, Audience: &pb.Audience{Everyone: true}, CorrectionOf: key.Id}
	if _, err := c.SaveDraft(ctx, connect.NewRequest(correction)); connect.CodeOf(err) != connect.CodeFailedPrecondition {
		t.Fatalf("correction of a draft: %v", err)
	}
	campaignLaunch(t, c, ctx, input)
	campaignProcess(t, c, ctx, true)
	saved, err := c.SaveDraft(ctx, connect.NewRequest(correction))
	if err != nil {
		t.Fatal(err)
	}
	if saved.Msg.Id == key.Id || saved.Msg.CorrectionOf != key.Id {
		t.Fatal(saved.Msg)
	}
	recipientCtx := withUser(ctx, "c0000000-0000-0000-0000-000000000001")
	original, err := c.List(recipientCtx, connect.NewRequest(&pb.InboxQuery{}))
	if err != nil || len(original.Msg.Items) != 1 {
		t.Fatalf("original: %v, %v", original, err)
	}
	id := original.Msg.Items[0].Id
	if _, err = c.Acknowledge(recipientCtx, connect.NewRequest(&pb.NoticeKey{Id: id})); err != nil {
		t.Fatal(err)
	}
	preview, err := c.PreviewCampaign(ctx, connect.NewRequest(&pb.CampaignKey{Id: saved.Msg.Id, Version: saved.Msg.Version}))
	if err != nil {
		t.Fatal(err)
	}
	campaignLaunch(t, c, ctx, &pb.Launch{Id: saved.Msg.Id, Version: saved.Msg.Version, Token: preview.Msg.Token})
	campaignProcess(t, c, ctx, true)
	inbox, err := c.List(recipientCtx, connect.NewRequest(&pb.InboxQuery{}))
	if err != nil || len(inbox.Msg.Items) != 2 {
		t.Fatalf("correction: %v, %v", inbox, err)
	}
	updated, err := c.GetNotice(recipientCtx, connect.NewRequest(&pb.NoticeKey{Id: inbox.Msg.Items[0].Id}))
	if err != nil || updated.Msg.OriginalId != id || updated.Msg.AcknowledgedAt != 0 {
		t.Fatalf("link to original: %v, %v", updated, err)
	}
	page, err := c.ListCampaigns(ctx, connect.NewRequest(&pb.CampaignQuery{Limit: 1}))
	if err != nil {
		t.Fatal(err)
	}
	if page.Msg.Items[0].Id != saved.Msg.Id || page.Msg.NextBeforeId != saved.Msg.Id {
		t.Fatal(page.Msg)
	}
	next, err := c.ListCampaigns(ctx, connect.NewRequest(&pb.CampaignQuery{Limit: 1, BeforeId: page.Msg.NextBeforeId}))
	if err != nil {
		t.Fatal(err)
	}
	if next.Msg.Items[0].Id != key.Id || next.Msg.NextBeforeId != 0 {
		t.Fatal(next.Msg)
	}
}

func TestCampaignIncompleteDraftAndSchedule(t *testing.T) {
	c, _, ctx := campaignSetup(t, 1)
	draft, err := c.SaveDraft(ctx, connect.NewRequest(&pb.Campaign{Content: &pb.Content{Title: "Черновик"}}))
	if err != nil {
		t.Fatal(err)
	}
	key := &pb.CampaignKey{Id: draft.Msg.Id, Version: draft.Msg.Version}
	if _, err = c.PreviewCampaign(ctx, connect.NewRequest(key)); connect.CodeOf(err) != connect.CodeInvalidArgument {
		t.Fatalf("incomplete preview: %v", err)
	}
	draft.Msg.Content.Body = "Текст"
	draft.Msg.Content.ExpiresAt = time.Now().Add(time.Hour).Unix()
	draft.Msg.Audience = &pb.Audience{Everyone: true}
	saved, err := c.SaveDraft(ctx, connect.NewRequest(draft.Msg))
	if err != nil {
		t.Fatal(err)
	}
	key.Version = saved.Msg.Version
	first, err := c.PreviewCampaign(ctx, connect.NewRequest(key))
	if err != nil {
		t.Fatal(err)
	}
	second, err := c.PreviewCampaign(ctx, connect.NewRequest(key))
	if err != nil {
		t.Fatal(err)
	}
	input := &pb.Launch{Id: key.Id, Version: key.Version, Token: first.Msg.Token}
	if _, err = c.LaunchCampaign(ctx, connect.NewRequest(input)); connect.CodeOf(err) != connect.CodeFailedPrecondition {
		t.Fatalf("obsolete preview: %v", err)
	}
	input.Token = second.Msg.Token
	input.ScheduledAt = saved.Msg.Content.ExpiresAt
	if _, err = c.LaunchCampaign(ctx, connect.NewRequest(input)); connect.CodeOf(err) != connect.CodeInvalidArgument {
		t.Fatalf("scheduling after expiry: %v", err)
	}
}

func TestCampaignConcurrentWorkers(t *testing.T) {
	c, _, ctx := campaignSetup(t, 401)
	key, input := campaignDraft(t, c, ctx, true)
	campaignLaunch(t, c, ctx, input)
	done := make(chan error, 4)
	for range 4 {
		go func() {
			for {
				work, err := c.processCampaign(ctx)
				if err != nil || !work {
					done <- err
					return
				}
			}
		}()
	}
	for range 4 {
		if err := <-done; err != nil {
			t.Fatal(err)
		}
	}
	result, err := c.GetReport(ctx, connect.NewRequest(key))
	if err != nil {
		t.Fatal(err)
	}
	if result.Msg.Campaign.Status != "sent" || result.Msg.Delivery.Published != 401 || len(result.Msg.Acknowledgements) != 401 {
		t.Fatalf("incomplete result: %v", result.Msg.Delivery)
	}
}
func TestCampaignExplicitRecipientScopeChange(t *testing.T) {
	c, dir, ctx := campaignSetup(t, 1)
	dir.staff = true
	grant := func(faculty int32) {
		t.Helper()
		scope, err := proto.Marshal(&pb.Access{FacultyCodes: []int32{faculty}})
		if err != nil {
			t.Fatal(err)
		}
		if err = c.db.Exec(`INSERT INTO notification_grants(user_uuid,full_name,scope,granted_by) VALUES(?,'Автор',?,?)
       ON CONFLICT (user_uuid) DO UPDATE SET scope=excluded.scope`, campaignOwner, scope, campaignOther).Error; err != nil {
			t.Fatal(err)
		}
	}
	grant(1)
	draft, err := c.SaveDraft(ctx, connect.NewRequest(&pb.Campaign{
		Content:  &pb.Content{Title: "Встреча", Body: "Актовый зал"},
		Audience: &pb.Audience{UserUuids: dir.ids},
	}))
	if err != nil {
		t.Fatal(err)
	}
	key := connect.NewRequest(&pb.CampaignKey{Id: draft.Msg.Id, Version: draft.Msg.Version})
	preview, err := c.PreviewCampaign(ctx, key)
	if err != nil {
		t.Fatal(err)
	}
	launch := &pb.Launch{Id: key.Msg.Id, Version: key.Msg.Version, Token: preview.Msg.Token}
	campaignLaunch(t, c, ctx, launch)
	grant(2)
	if _, err = c.CancelCampaign(ctx, key); connect.CodeOf(err) != connect.CodePermissionDenied {
		t.Fatalf("cancel with unrelated grant: %v", err)
	}
	if _, err = c.LaunchCampaign(ctx, connect.NewRequest(launch)); connect.CodeOf(err) != connect.CodePermissionDenied {
		t.Fatalf("retry with unrelated grant: %v", err)
	}
	grant(1)
	campaignProcess(t, c, ctx, true)
	if _, err = c.GetReport(ctx, key); err != nil {
		t.Fatal(err)
	}
	grant(2)
	if _, err = c.GetReport(ctx, key); connect.CodeOf(err) != connect.CodePermissionDenied {
		t.Fatalf("report with unrelated grant: %v", err)
	}
	if _, err = c.GetCampaign(ctx, key); connect.CodeOf(err) != connect.CodePermissionDenied {
		t.Fatalf("details with unrelated grant: %v", err)
	}
}

func TestCampaignRevocationBetweenBatchesStopsEmail(t *testing.T) {
	c, dir, ctx := campaignSetup(t, campaignBatchSize+1)
	key, input := campaignDraft(t, c, ctx, false)
	if err := c.db.Exec("INSERT INTO notification_preferences(recipient_uuid,category,email_enabled) VALUES (?,'announcements',true)", dir.ids[0]).Error; err != nil {
		t.Fatal(err)
	}
	campaignLaunch(t, c, ctx, input)
	campaignProcess(t, c, ctx, true)
	first, err := c.GetReport(ctx, connect.NewRequest(key))
	if err != nil || first.Msg.Delivery.EmailPending != 1 {
		t.Fatalf("first batch: %v, %v", first, err)
	}
	dir.revoked = true
	campaignProcess(t, c, ctx, true)
	dir.revoked = false
	result, err := c.GetReport(ctx, connect.NewRequest(key))
	if err != nil {
		t.Fatal(err)
	}
	r := result.Msg
	if r.Campaign.Status != "failed" || r.Delivery.Published != campaignBatchSize || r.Delivery.EmailPending != 0 || r.Delivery.EmailSkipped != campaignBatchSize || r.SkippedCount != 1 {
		t.Fatal(r)
	}
}

func TestImmediateCampaignUsesQueueClock(t *testing.T) {
	c, _, ctx := campaignSetup(t, 1)
	key, launch := campaignDraft(t, c, ctx, false)
	// NOW() stays fixed in the enclosing transaction even if the application clock advances.
	tx := c.db.WithContext(ctx).Begin()
	defer tx.Rollback()
	c.db = tx
	var start time.Time
	if err := tx.Raw("SELECT now()").Row().Scan(&start); err != nil {
		t.Fatal(err)
	}
	campaignLaunch(t, c, ctx, launch)
	var retry time.Time
	if err := tx.Raw("SELECT retry_at FROM campaigns WHERE id=?", key.Id).Row().Scan(&retry); err != nil {
		t.Fatal(err)
	}
	if !retry.Equal(start) {
		t.Fatalf("immediate campaign due at %v instead of database time %v", retry, start)
	}
	campaignProcess(t, c, ctx, true)
}
