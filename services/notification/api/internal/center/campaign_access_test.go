package center

import (
	"testing"

	"connectrpc.com/connect"
	"google.golang.org/protobuf/proto"

	mdm "fesmu/contract/mdm/service"
	pb "fesmu/contract/notification/service"
)

func TestCampaignRevokeDuringLookup(t *testing.T) {
	c, dir, ctx := campaignSetup(t, 1)
	dir.staff = true
	scope, err := proto.Marshal(&pb.Access{Global: true})
	if err != nil {
		t.Fatal(err)
	}
	if err := c.db.Exec("INSERT INTO notification_grants(user_uuid,full_name,scope,granted_by) VALUES(?,'Автор',?,?)", campaignOwner, scope, campaignOther).Error; err != nil {
		t.Fatal(err)
	}
	_, input := campaignDraft(t, c, ctx, false)
	campaignLaunch(t, c, ctx, input)
	c.directory = audienceDirectory(func(q *mdm.UserDirectoryFetchRequest) *mdm.UserDirectoryFetchResponse {
		if err := c.db.Exec("DELETE FROM notification_grants WHERE user_uuid=?", campaignOwner).Error; err != nil {
			t.Fatal(err)
		}
		return &mdm.UserDirectoryFetchResponse{ProfileKind: q.ProfileKind, Users: []*mdm.UserDirectoryEntry{{Uuid: dir.ids[0], FullName: "Студент"}}}
	})
	campaignProcess(t, c, ctx, true)
	var n int
	if err := c.db.Raw("SELECT count(*) FROM notifications").Row().Scan(&n); err != nil {
		t.Fatal(err)
	}
	if n != 0 {
		t.Fatalf("sent %d after revocation", n)
	}
}

func TestCampaignReportInactive(t *testing.T) {
	c, dir, ctx := campaignSetup(t, 2)
	dir.staff = true
	scope, err := proto.Marshal(&pb.Access{FacultyCodes: []int32{1}})
	if err != nil {
		t.Fatal(err)
	}
	if err := c.db.Exec("INSERT INTO notification_grants(user_uuid,full_name,scope,granted_by) VALUES(?,'Автор',?,?)", campaignOwner, scope, campaignOther).Error; err != nil {
		t.Fatal(err)
	}
	draft, err := c.SaveDraft(ctx, connect.NewRequest(&pb.Campaign{
		Content:  &pb.Content{Title: "Тест", Body: "Пример", Important: true, RequireAck: true},
		Audience: &pb.Audience{Students: []*pb.Facet{{FacultyCode: 1}}},
	}))
	if err != nil {
		t.Fatal(err)
	}
	key := connect.NewRequest(&pb.CampaignKey{Id: draft.Msg.Id, Version: draft.Msg.Version})
	preview, err := c.PreviewCampaign(ctx, key)
	if err != nil {
		t.Fatal(err)
	}
	campaignLaunch(t, c, ctx, &pb.Launch{Id: key.Msg.Id, Version: key.Msg.Version, Token: preview.Msg.Token})
	campaignProcess(t, c, ctx, true)
	dir.ids = dir.ids[:1]
	r, err := c.GetReport(ctx, key)
	if err != nil {
		t.Fatalf("report with one inactive recipient: %v", err)
	}
	if r.Msg.Delivery.Published != 2 || len(r.Msg.Acknowledgements) != 1 || r.Msg.Acknowledgements[0].Person.Uuid != dir.ids[0] {
		t.Fatalf("unexpected access to inactive user")
	}
}
