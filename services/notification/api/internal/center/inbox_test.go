package center

import (
	"testing"

	"connectrpc.com/connect"
	pb "fesmu/contract/notification/service"
)

func TestInboxReadDoesNotAcknowledgeAndHonorsBoundary(t *testing.T) {
	c, dir, _ := campaignSetup(t, 2)
	a, b := dir.ids[0], dir.ids[1]
	ctx, other := withUser(t.Context(), a), withUser(t.Context(), b)
	if _, err := c.Publish(testSource(t), connect.NewRequest(testEvent("required", a, b))); err != nil {
		t.Fatal(err)
	}
	first, err := c.List(ctx, connect.NewRequest(&pb.InboxQuery{PendingAckOnly: true}))
	if err != nil || len(first.Msg.Items) != 1 || first.Msg.Counts.PendingAck != 1 || first.Msg.Counts.Unread != 1 {
		t.Fatal(first, err)
	}
	id := first.Msg.Items[0].Id
	key := connect.NewRequest(&pb.NoticeKey{Id: id})
	if _, err := c.GetNotice(other, key); connect.CodeOf(err) != connect.CodeNotFound {
		t.Fatal("foreign read", err)
	}
	if _, err := c.SetRead(other, connect.NewRequest(&pb.ReadChange{Id: id, Read: true})); connect.CodeOf(err) != connect.CodeNotFound {
		t.Fatal("foreign write", err)
	}
	if _, err := c.Acknowledge(other, key); connect.CodeOf(err) != connect.CodeFailedPrecondition {
		t.Fatal("foreign ack", err)
	}
	n, err := c.GetNotice(ctx, key)
	if err != nil || n.Msg.ReadAt != 0 || n.Msg.AcknowledgedAt != 0 {
		t.Fatal(n, err)
	}
	ordinary := testEvent("ordinary", a)
	ordinary.Content.RequireAck = false
	ordinary.Content.Category = "events"
	if _, err := c.Publish(testSource(t), connect.NewRequest(ordinary)); err != nil {
		t.Fatal(err)
	}
	counts, err := c.MarkAllRead(ctx, connect.NewRequest(&pb.ReadThrough{ThroughId: first.Msg.Counts.LatestId}))
	if err != nil || counts.Msg.Unread != 1 || counts.Msg.PendingAck != 1 || counts.Msg.LatestId <= id {
		t.Fatal(counts, err)
	}
	if _, err := c.Acknowledge(ctx, connect.NewRequest(&pb.NoticeKey{Id: counts.Msg.LatestId})); connect.CodeOf(err) != connect.CodeFailedPrecondition {
		t.Fatal("ordinary ack", err)
	}
	page, err := c.List(ctx, connect.NewRequest(&pb.InboxQuery{Limit: 1}))
	if err != nil || len(page.Msg.Items) != 1 || page.Msg.NextBeforeId != counts.Msg.LatestId {
		t.Fatal(page, err)
	}
	next, err := c.List(ctx, connect.NewRequest(&pb.InboxQuery{BeforeId: page.Msg.NextBeforeId, Limit: 1}))
	if err != nil || len(next.Msg.Items) != 1 || next.Msg.NextBeforeId != 0 || next.Msg.Items[0].Id != id || next.Msg.Items[0].ReadAt == 0 || next.Msg.Items[0].AcknowledgedAt != 0 {
		t.Fatal(next, err)
	}
	filtered, err := c.List(ctx, connect.NewRequest(&pb.InboxQuery{UnreadOnly: true, Source: "example", Category: "events"}))
	if err != nil || len(filtered.Msg.Items) != 1 || filtered.Msg.Items[0].Id != counts.Msg.LatestId {
		t.Fatal(filtered, err)
	}
	ack, err := c.Acknowledge(ctx, key)
	if err != nil || ack.Msg.AcknowledgedAt == 0 {
		t.Fatal(ack, err)
	}
	repeated, err := c.Acknowledge(ctx, key)
	if err != nil || repeated.Msg.AcknowledgedAt != ack.Msg.AcknowledgedAt {
		t.Fatal(repeated, err)
	}
	unread, err := c.SetRead(ctx, connect.NewRequest(&pb.ReadChange{Id: id, Read: false}))
	if err != nil || unread.Msg.ReadAt != 0 || unread.Msg.AcknowledgedAt != ack.Msg.AcknowledgedAt {
		t.Fatal(unread, err)
	}
	retried, err := c.Acknowledge(ctx, key)
	if err != nil || retried.Msg.ReadAt != 0 || retried.Msg.AcknowledgedAt != ack.Msg.AcknowledgedAt {
		t.Fatal("duplicate acknowledgement overwrote manual unread", retried, err)
	}
	counts, err = c.UnreadCount(ctx, connect.NewRequest(&pb.Empty{}))
	if err != nil || counts.Msg.PendingAck != 0 || counts.Msg.Unread != 2 {
		t.Fatal(counts, err)
	}
	theirs, err := c.UnreadCount(other, connect.NewRequest(&pb.Empty{}))
	if err != nil || theirs.Msg.PendingAck != 1 || theirs.Msg.Unread != 1 {
		t.Fatal(theirs, err)
	}
	prefs, err := c.GetPreferences(other, connect.NewRequest(&pb.Empty{}))
	if err != nil || len(prefs.Msg.Sources) != 1 || prefs.Msg.Sources[0] != "example" || len(prefs.Msg.AvailableCategories) != 2 {
		t.Fatal(prefs, err)
	}
}

func TestInboxCorrectionLinksOnlyRecipientsOwnOriginal(t *testing.T) {
	c, dir, owner := campaignSetup(t, 1)
	original, launch := campaignDraft(t, c, owner, true)
	campaignLaunch(t, c, owner, launch)
	campaignProcess(t, c, owner, true)
	dir.ids = append(dir.ids, campaignOther)
	draft, err := c.SaveDraft(owner, connect.NewRequest(&pb.Campaign{
		Content:  &pb.Content{Title: "Исправление", Body: "Встреча в аудитории"},
		Audience: &pb.Audience{Everyone: true}, CorrectionOf: original.Id,
	}))
	if err != nil {
		t.Fatal(err)
	}
	preview, err := c.PreviewCampaign(owner, connect.NewRequest(&pb.CampaignKey{Id: draft.Msg.Id, Version: draft.Msg.Version}))
	if err != nil {
		t.Fatal(err)
	}
	campaignLaunch(t, c, owner, &pb.Launch{Id: draft.Msg.Id, Version: draft.Msg.Version, Token: preview.Msg.Token})
	campaignProcess(t, c, owner, true)
	for i, uuid := range dir.ids {
		ctx := withUser(t.Context(), uuid)
		page, err := c.List(ctx, connect.NewRequest(&pb.InboxQuery{}))
		if err != nil || len(page.Msg.Items) != 2-i {
			t.Fatal(page, err)
		}
		item, err := c.GetNotice(ctx, connect.NewRequest(&pb.NoticeKey{Id: page.Msg.Items[0].Id}))
		if err != nil {
			t.Fatal(err)
		}
		opened, err := c.SetRead(ctx, connect.NewRequest(&pb.ReadChange{Id: item.Msg.Id, Read: true}))
		if err != nil || opened.Msg.OriginalId != item.Msg.OriginalId || page.Msg.Items[0].OriginalId != item.Msg.OriginalId {
			t.Fatal(opened, err)
		}
		if i == 0 && item.Msg.OriginalId != page.Msg.Items[1].Id || i == 1 && item.Msg.OriginalId != 0 {
			t.Fatal(item.Msg)
		}
	}
}

func TestInboxPortalPreferencesAndLegacyEmailUpdate(t *testing.T) {
	c, dir, _ := campaignSetup(t, 2)
	c.categories = []string{"testing", "events"}
	ctx := withUser(t.Context(), dir.ids[0])
	other := withUser(t.Context(), dir.ids[1])
	empty := connect.NewRequest(&pb.Empty{})
	initial, err := c.GetPreferences(ctx, empty)
	if err != nil || initial.Msg.Portal == nil || initial.Msg.Portal.ManualRead || len(initial.Msg.Portal.MutedCategories) != 0 {
		t.Fatal(initial, err)
	}

	opts := &pb.PortalPreferences{ManualRead: true, MutedCategories: []string{"testing", "testing"}}
	saved, err := c.UpdatePreferences(ctx, connect.NewRequest(&pb.Preferences{Portal: opts}))
	if err != nil || !saved.Msg.Portal.GetManualRead() || len(saved.Msg.Portal.MutedCategories) != 1 {
		t.Fatal(saved, err)
	}
	legacy, err := c.UpdatePreferences(ctx, connect.NewRequest(&pb.Preferences{EmailCategories: []string{"testing"}}))
	if err != nil || !legacy.Msg.Portal.GetManualRead() || len(legacy.Msg.Portal.MutedCategories) != 1 {
		t.Fatal(legacy, err)
	}
	bad := &pb.Preferences{Portal: &pb.PortalPreferences{MutedCategories: []string{"unknown"}}}
	if _, err := c.UpdatePreferences(ctx, connect.NewRequest(bad)); connect.CodeOf(err) != connect.CodeInvalidArgument {
		t.Fatal(err)
	}
	prefs, err := c.GetPreferences(ctx, empty)
	if err != nil || !prefs.Msg.Portal.GetManualRead() || len(prefs.Msg.Portal.MutedCategories) != 1 || prefs.Msg.Portal.MutedCategories[0] != "testing" || len(prefs.Msg.EmailCategories) != 1 {
		t.Fatal(prefs, err)
	}
	theirs, err := c.GetPreferences(other, empty)
	if err != nil || theirs.Msg.Portal.GetManualRead() || len(theirs.Msg.Portal.GetMutedCategories()) != 0 || len(theirs.Msg.EmailCategories) != 0 {
		t.Fatal(theirs, err)
	}

	required := testEvent("required", dir.ids...)
	important := testEvent("important", dir.ids...)
	important.Content.RequireAck = false
	regular := testEvent("regular", dir.ids...)
	regular.Content.Important, regular.Content.RequireAck = false, false
	regular.Content.Category = "events"
	muted := testEvent("muted", dir.ids...)
	muted.Content.Important, muted.Content.RequireAck = false, false
	for _, event := range []*pb.Event{required, important, regular, muted} {
		status, err := c.Publish(testSource(t), connect.NewRequest(event))
		if err != nil || status.Msg.EmailPending != map[string]int32{"testing": 1}[event.Content.Category] {
			t.Fatal(status, err)
		}
	}
	bell := connect.NewRequest(&pb.InboxQuery{BellOnly: true})
	visible, err := c.List(ctx, bell)
	if err != nil || len(visible.Msg.Items) != 3 || visible.Msg.Counts.BellUnread != 3 || visible.Msg.Counts.Unread != 4 || visible.Msg.Counts.PendingAck != 1 {
		t.Fatal(visible, err)
	}
	for _, n := range visible.Msg.Items {
		if n.Content.Category == "testing" && !n.Content.Important {
			t.Fatal(n)
		}
	}
	history, err := c.List(ctx, connect.NewRequest(&pb.InboxQuery{UnreadOnly: true}))
	if err != nil || len(history.Msg.Items) != 4 || history.Msg.Items[0].Id != visible.Msg.Counts.LatestId {
		t.Fatal(history, err)
	}
	all, err := c.List(other, bell)
	if err != nil || len(all.Msg.Items) != 4 || all.Msg.Counts.BellUnread != 4 {
		t.Fatal(all, err)
	}
	if _, err := c.SetRead(ctx, connect.NewRequest(&pb.ReadChange{Id: visible.Msg.Items[0].Id, Read: true})); err != nil {
		t.Fatal(err)
	}
	counts, err := c.UnreadCount(ctx, empty)
	if err != nil || counts.Msg.BellUnread != 2 || counts.Msg.Unread != 3 || counts.Msg.PendingAck != 1 {
		t.Fatal(counts, err)
	}

	recent := &pb.InboxQuery{BellOnly: true, UnreadOnly: true, Limit: 1}
	for i, expected := range visible.Msg.Items[1:] {
		page, err := c.List(ctx, connect.NewRequest(recent))
		if err != nil || len(page.Msg.Items) != 1 || page.Msg.Items[0].Id != expected.Id || page.Msg.Counts.BellUnread != 2 {
			t.Fatal("unread bell page", page, err)
		}
		if i == 0 && page.Msg.NextBeforeId != expected.Id || i == 1 && page.Msg.NextBeforeId != 0 {
			t.Fatal("unread bell cursor", page.Msg.NextBeforeId)
		}
		recent.BeforeId = page.Msg.NextBeforeId
	}

	if _, err := c.UpdatePreferences(ctx, connect.NewRequest(&pb.Preferences{Portal: &pb.PortalPreferences{}})); err != nil {
		t.Fatal(err)
	}
	reset, err := c.GetPreferences(ctx, empty)
	if err != nil || reset.Msg.Portal == nil || reset.Msg.Portal.ManualRead || len(reset.Msg.Portal.MutedCategories) != 0 {
		t.Fatal(reset, err)
	}
	counts, err = c.UnreadCount(ctx, empty)
	if err != nil || counts.Msg.BellUnread != 3 || counts.Msg.Unread != 3 {
		t.Fatal(counts, err)
	}
}
