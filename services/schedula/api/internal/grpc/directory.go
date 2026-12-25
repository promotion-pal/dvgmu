package grpc

import (
	"context"
	"errors"
	"regexp"
	"slices"
	"strings"

	"connectrpc.com/connect"

	"dvgmu/schedula/internal/service"
	mdm "fesmu/contract/mdm/service"
	mdmconnect "fesmu/contract/mdm/service/serviceconnect"
)

func studentGroups(ctx context.Context, directory mdmconnect.UserDirectoryServiceClient, id string) ([]string, error) {
	response, err := directory.UserDirectoryFetch(ctx, connect.NewRequest(&mdm.UserDirectoryFetchRequest{
		ProfileKind: "student", ActiveStudentsOnly: true, UserUuids: []string{id}, Limit: 1,
	}))
	if err != nil || response.Msg.GetProfileKind() != "student" {
		return nil, directoryUnavailable()
	}
	var groups []string
	for _, user := range response.Msg.GetUsers() {
		if user.GetUuid() != id {
			continue
		}
		for _, student := range user.GetStudents() {
			group := strings.TrimSpace(student.GetGroup())
			if group != "" && !slices.Contains(groups, group) {
				groups = append(groups, group)
			}
		}
	}
	return groups, nil
}

var recordBookNumber = regexp.MustCompile(`^[0-9]{7}$`)

func enrollmentForAssignment(ctx context.Context, directory mdmconnect.UserDirectoryServiceClient, recordBook, group string) (string, string, error) {
	recordBook, group = strings.TrimSpace(recordBook), strings.TrimSpace(group)
	if !recordBookNumber.MatchString(recordBook) || group == "" {
		return "", "", connect.NewError(connect.CodeInvalidArgument, errors.New("укажите группу и семь цифр номера зачётной книжки"))
	}
	resp, err := directory.UserDirectoryFetch(ctx, connect.NewRequest(&mdm.UserDirectoryFetchRequest{
		ProfileKind: "student", ActiveStudentsOnly: true, RecordBook: recordBook, StudentGroup: group, Limit: 2,
	}))
	if err != nil || resp.Msg.GetProfileKind() != "student" {
		return "", "", directoryUnavailable()
	}
	users := resp.Msg.GetUsers()
	if len(users) == 1 && resp.Msg.GetNextOffset() == 0 && users[0].GetUuid() != "" {
		for _, enrollment := range users[0].GetStudents() {
			canonical := strings.TrimSpace(enrollment.GetGroup())
			if strings.EqualFold(canonical, group) {
				return users[0].GetUuid(), canonical, nil
			}
		}
	}
	return "", "", connect.NewError(connect.CodeInvalidArgument, errors.New("проверьте группу и номер зачётной книжки: требуется одно действующее зачисление"))
}

func Students(directory mdmconnect.UserDirectoryServiceClient) service.GroupsFetch {
	return func(ctx context.Context) ([]service.Group, error) {
		response, err := directory.UserDirectoryFetch(ctx, connect.NewRequest(&mdm.UserDirectoryFetchRequest{
			ProfileKind: "student", ActiveStudentsOnly: true, IncludeFacets: true, Limit: 1,
		}))
		if err != nil || response.Msg.GetProfileKind() != "student" {
			return nil, directoryUnavailable()
		}
		rows := response.Msg.GetStudentFacets()
		groups := make([]service.Group, 0, len(rows))
		for _, row := range rows {
			faculty := reviewFaculty(row.FacultyCode)
			groups = append(groups, service.Group{Code: row.Group, Course: row.Course, Count: row.Count, Faculty: faculty})
		}
		return groups, nil
	}
}

func reviewFaculty(program int32) int32 {
	switch program {
	case 10, 20, 30, 40, 71:
		return program
	case 11:
		return 40
	case 55, 56, 57:
		return 71
	default:
		return 0
	}
}

// Resolve only active members of this exact cohort. The service additionally
// intersects these IDs with dated subgroup memberships.
func AlertRoster(directory mdmconnect.UserDirectoryServiceClient) service.Roster {
	return func(ctx context.Context, group string, course int32) ([]string, error) {
		var ids []string
		for offset := int32(0); ; {
			resp, err := directory.UserDirectoryFetch(ctx, connect.NewRequest(&mdm.UserDirectoryFetchRequest{
				ProfileKind: "student", ActiveStudentsOnly: true, StudentGroup: group, Course: course, Limit: 200, Offset: offset,
			}))
			if err != nil || resp.Msg.GetProfileKind() != "student" {
				return nil, directoryUnavailable()
			}
			for _, u := range resp.Msg.Users {
				for _, e := range u.Students {
					if strings.TrimSpace(e.Group) == group && e.Course == course {
						ids = append(ids, u.Uuid)
						break
					}
				}
			}
			if resp.Msg.NextOffset <= offset {
				return ids, nil
			}
			offset = resp.Msg.NextOffset
		}
	}
}
