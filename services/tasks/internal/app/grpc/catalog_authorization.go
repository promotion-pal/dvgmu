package grpc

import (
	"context"
	"errors"

	"connectrpc.com/connect"
	"dvgmu/tasks/internal/access"
	"fesmu/contract/tasks/service/serviceconnect"
)

func catalogAuthorization(applicant *access.ApplicantResolver) connect.UnaryInterceptorFunc {
	return func(next connect.UnaryFunc) connect.UnaryFunc {
		return func(ctx context.Context, req connect.AnyRequest) (connect.AnyResponse, error) {
			if applicant == nil {
				return nil, connect.NewError(connect.CodeUnimplemented, errors.New("catalog session authentication is not configured"))
			}
			var err error
			switch req.Spec().Procedure {
			case serviceconnect.CatalogServiceGetServiceProcedure, serviceconnect.CatalogServiceListServicesProcedure, serviceconnect.CatalogServiceListRequestServicesProcedure,
				serviceconnect.DirectionServiceGetDirectionProcedure, serviceconnect.DirectionServiceListDirectionsProcedure,
				serviceconnect.StatusServiceGetStatusProcedure, serviceconnect.StatusServiceListStatusesProcedure,
				serviceconnect.PriorityServiceGetPriorityProcedure, serviceconnect.PriorityServiceListPrioritiesProcedure,
				serviceconnect.ServiceFormServiceGetServiceFormProcedure, serviceconnect.ServiceSettingsServiceListAvailableRoomsProcedure:
				var user access.Applicant
				user, err = applicant.Resolve(ctx, req.Header())
				ctx = access.WithApplicant(ctx, user)
			case serviceconnect.QueueServiceListMyQueuesProcedure, serviceconnect.QueueServiceGetReviewQueueProcedure,
				serviceconnect.QueueServiceUpdateReviewQueueProcedure, serviceconnect.QueueServiceRecoverReviewTaskProcedure:
				// These methods already enforce session or admin access in the controller.
			default:
				err = applicant.RequireAdmin(ctx, req.Header())
			}
			if err != nil {
				return nil, err
			}
			return next(ctx, req)
		}
	}
}
