package grpc

import (
	"context"
	"testing"

	"connectrpc.com/connect"
	"dvgmu/schedula/internal/service"
	mdm "fesmu/contract/mdm/service"
	mdmconnect "fesmu/contract/mdm/service/serviceconnect"
)

type seedDirectoryClient struct {
	mdmconnect.UserServiceClient
}

func (seedDirectoryClient) StudentGroupsList(_ context.Context, req *connect.Request[mdm.StudentGroupsListRequest]) (*connect.Response[mdm.StudentGroupsListResponse], error) {
	if req.Msg.GetCourse() == 5 && (req.Msg.GetFaculty() == 10 || req.Msg.GetFaculty() == 11) {
		return connect.NewResponse(&mdm.StudentGroupsListResponse{Groups: []string{"10503"}}), nil
	}
	return connect.NewResponse(&mdm.StudentGroupsListResponse{}), nil
}

func (seedDirectoryClient) StudentGroupMembersList(_ context.Context, req *connect.Request[mdm.StudentGroupMembersListRequest]) (*connect.Response[mdm.StudentGroupMembersListResponse], error) {
	count := int(req.Msg.GetFaculty()) - 8
	students := make([]*mdm.StudentGroupMember, count)
	for i := range students {
		students[i] = &mdm.StudentGroupMember{GroupCode: "10503"}
	}
	return connect.NewResponse(&mdm.StudentGroupMembersListResponse{Students: students}), nil
}

func TestStudentsReturnsEnrollmentCountsAndOriginalFaculty(t *testing.T) {
	groups, err := Students(seedDirectoryClient{})(context.Background())
	if err != nil {
		t.Fatal(err)
	}
	byFaculty := make(map[int32]service.Group, len(groups))
	for _, group := range groups {
		byFaculty[group.Faculty] = group
	}
	for faculty, wantCount := range map[int32]int32{10: 2, 11: 3} {
		group, ok := byFaculty[faculty]
		if !ok || group.Code != "10503" || group.Course != 5 || group.Count != wantCount {
			t.Fatalf("group for faculty %d = %+v, want code 10503, course 5, count %d", faculty, group, wantCount)
		}
	}
}
