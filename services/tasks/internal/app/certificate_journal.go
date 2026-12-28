package app

import (
 "context"
 "encoding/json"
 "errors"
 "fmt"
 "net/http"
 "strconv"
 "strings"
 "time"

 "connectrpc.com/connect"
 "dvgmu/tasks/internal/access"
 "dvgmu/tasks/internal/service"
 "dvgmu/tasks/internal/storage"
 api "fesmu/contract/tasks/service"
 "google.golang.org/protobuf/types/known/structpb"
 "google.golang.org/protobuf/types/known/timestamppb"
 "gorm.io/gorm"
)

// The dormitory portal uses the Tasks database for its student orders.
type certificateJournal struct {
 db *gorm.DB
 resolver *access.ApplicantResolver
 documents service.DocumentTemplates
 location *time.Location
 rooms service.RoomDirectory
}

type localOrder struct {
 ID,TaskID,StudentMdmID,ServiceID,VersionID int64
 TaskUUID,TaskNumber,Author,StudentName,Faculty,StudentGroup,RecordBook,ServiceName,DeliveryMethod string
 Copies int32
 CreatedAt time.Time
 RegisteredAt,ReadyAt,IssuedAt *time.Time
 PreparedBy,IssuedBy,CancelReason string
 Manual []byte
}

func (o localOrder) entry() *api.CertificateOrderEntry {
 item:=&api.CertificateOrderEntry{Id:o.ID, StudentMdmId:o.StudentMdmID,StudentName:o.StudentName,Faculty:o.Faculty,Group:o.StudentGroup,RecordBook:o.RecordBook,ServiceId:o.ServiceID,ServiceName:o.ServiceName,VersionId:o.VersionID,TaskNumber:o.TaskNumber,Copies:o.Copies,DeliveryMethod:o.DeliveryMethod,CreatedAt:timestamppb.New(o.CreatedAt),Status:api.CertificateOrderStatus_CERTIFICATE_ORDER_STATUS_ORDERED,PreparedBy:o.PreparedBy,IssuedBy:o.IssuedBy,CancelReason:o.CancelReason}
 if o.RegisteredAt!=nil {item.RegisteredAt=timestamppb.New(*o.RegisteredAt);item.RegistryNumber=strconv.FormatInt(o.ID,10)}
 if o.ReadyAt!=nil {item.ReadyAt=timestamppb.New(*o.ReadyAt);item.Status=api.CertificateOrderStatus_CERTIFICATE_ORDER_STATUS_READY}
 if o.IssuedAt!=nil {item.IssuedAt=timestamppb.New(*o.IssuedAt);item.Status=api.CertificateOrderStatus_CERTIFICATE_ORDER_STATUS_ISSUED}
 if o.CancelReason!="" {item.Status=api.CertificateOrderStatus_CERTIFICATE_ORDER_STATUS_CANCELLED}
 return item
}
func journalError(code connect.Code,msg string) error{return connect.NewError(code,errors.New(msg))}

func (j *certificateJournal) actor(ctx context.Context,h http.Header)(access.Applicant,error){
 if j.resolver==nil{return access.Applicant{},journalError(connect.CodeUnavailable,"Не настроено подключение к МДМ")}
 return j.resolver.Resolve(ctx,h)
}

func (j *certificateJournal) CertificateOrder(ctx context.Context,r *connect.Request[api.CertificateOrderRequest])(*connect.Response[api.CertificateOrderResponse],error){
 actor,err:=j.actor(ctx,r.Header());if err!=nil{return nil,err}
 in:=r.Msg
 if !actor.IsStudent || in.UserId!=0 {return nil,journalError(connect.CodePermissionDenied,"Заказ доступен студенту для себя")}
 if in.ServiceId<=0 || in.VersionId<=0 || in.Copies<1 || in.Copies>10 || (in.DeliveryMethod!="paper" && (in.DeliveryMethod!="electronic" || in.Copies!=1)){return nil,journalError(connect.CodeInvalidArgument,"Проверьте параметры справки")}
 profile,err:=j.resolver.DocumentProfile(ctx,actor.ID,true)
 if err!=nil{return nil,err}
 if profile.GetStudent()==nil{return nil,journalError(connect.CodeFailedPrecondition,"Нет однозначной записи об обучении")}
 uid,err:=strconv.ParseInt(r.Header().Get("X-Authenticated-User-ID"),10,64)
 if err!=nil || uid<=0 {return nil,journalError(connect.CodeUnauthenticated,"Нет идентификатора пользователя")}
 var order localOrder
 err=j.db.WithContext(ctx).Transaction(func(tx *gorm.DB)error{
 entry,err:=(storage.DocumentTemplates{DB:tx}).CertificateVersion(ctx,in.ServiceId,0)
 if err!=nil && !errors.Is(err,gorm.ErrRecordNotFound){return err}
 if err!=nil || entry.PublishedVersionID!=in.VersionId || (in.DeliveryMethod=="paper" && !entry.Paper) || (in.DeliveryMethod=="electronic" && !entry.Electronic){return journalError(connect.CodeFailedPrecondition,"Обновите каталог услуг")}
 st:=profile.Student
 order=localOrder{Author:actor.ID,StudentMdmID:uid,StudentName:actor.FullName,Faculty:st.GetFaculty(),StudentGroup:st.GetGroup(),RecordBook:st.GetRecordBook(),ServiceID:entry.ID,ServiceName:entry.Name,VersionID:in.VersionId,Copies:in.Copies,DeliveryMethod:in.DeliveryMethod}
 if err:=tx.Raw(`INSERT INTO task_certificate_orders(author,student_mdm_id,student_name,faculty,student_group,record_book,service_id,version_id,copies,delivery_method)
 VALUES(?,?,?,?,?,?,?,?,?,?) RETURNING id,created_at`,actor.ID,uid,actor.FullName,order.Faculty,order.StudentGroup,order.RecordBook,entry.ID,in.VersionId,in.Copies,in.DeliveryMethod).Row().Scan(&order.ID,&order.CreatedAt);err!=nil{return err}
 client:=service.NewTaskService(storage.NewTaskStorage(tx),j.location,j.rooms)
 delivery:=fmt.Sprintf("Бумажная копия, %d экз.",order.Copies)
 if order.DeliveryMethod=="electronic"{delivery="Электронная справка."}
 task,err:=client.CreateFromOrder(access.WithApplicant(ctx,actor),service.TaskRegistration{ServiceID:entry.ID,Title:entry.Name,Description:fmt.Sprintf("Заказ справки №%d. %s",order.ID,delivery),IdempotencyKey:fmt.Sprintf("fesmu-certificate:%d",order.ID),CertificateRoute:facultyRoute(int32(st.GetFacultyCode())),CertificateVersionID:in.VersionId,CertificateDeliveryMethod:in.DeliveryMethod},actor.ID)
 if err!=nil{return err}
 order.TaskNumber=task.Number
 return tx.Table("task_certificate_orders").Where("id=?",order.ID).Update("task_id",task.ID).Error
 })
 if err!=nil{return nil,journalError(connect.CodeFailedPrecondition,"Не удалось зарегистрировать справку. Проверьте услугу и маршрут")}
 return connect.NewResponse(&api.CertificateOrderResponse{Success:true,Order:order.entry()}),nil
}

func journalRows(db *gorm.DB)*gorm.DB{
 return db.Table("task_certificate_orders o").Select("o.*,t.uuid AS task_uuid,t.number AS task_number,s.name AS service_name").Joins("JOIN tasks t ON t.id=o.task_id JOIN services s ON s.id=o.service_id")
}
func (j *certificateJournal) CertificateMyFetch(ctx context.Context,r *connect.Request[api.CertificateMyFetchRequest])(*connect.Response[api.CertificateFetchResponse],error){
 actor,err:=j.actor(ctx,r.Header());if err!=nil{return nil,err}
 var rows []localOrder
 if err:=journalRows(j.db.WithContext(ctx)).Where("o.author=?",actor.ID).Order("o.id DESC").Find(&rows).Error;err!=nil{return nil,err}
 out:=&api.CertificateFetchResponse{}
 for _,o:=range rows {out.Orders=append(out.Orders,o.entry())}
 return connect.NewResponse(out),nil
}

func assignedOrder(ctx context.Context,db *gorm.DB,actor access.Applicant,id int64,number string)(localOrder,error){
 var o localOrder
 q:=journalRows(db.WithContext(ctx)).Where("o.author<>? AND t.assignee_uuid=?",actor.ID,actor.ID)
 if id>0 {q=q.Where("o.id=?",id)} else if number!="" {q=q.Where("t.number=?",number)} else {return o,journalError(connect.CodeInvalidArgument,"Укажите заказ")}
 if err:=q.Take(&o).Error;err!=nil{return o,journalError(connect.CodePermissionDenied,"Заказ недоступен")}
 if _,err:=storage.NewTaskStorage(db).GetAssigned(ctx,actor.ID,o.TaskUUID);err!=nil{return o,journalError(connect.CodePermissionDenied,"Нет доступа к заявке")}
 return o,nil
}
func (j *certificateJournal) CertificateFetch(ctx context.Context,r *connect.Request[api.CertificateFetchRequest])(*connect.Response[api.CertificateFetchResponse],error){
 actor,err:=j.actor(ctx,r.Header());if err!=nil{return nil,err}
 o,err:=assignedOrder(ctx,j.db,actor,0,r.Msg.TaskNumber);if err!=nil{return nil,err}
 return connect.NewResponse(&api.CertificateFetchResponse{Orders:[]*api.CertificateOrderEntry{o.entry()}}),nil
}
func (j *certificateJournal) CertificatePrintFields(ctx context.Context,r *connect.Request[api.CertificatePrintFieldsRequest])(*connect.Response[api.DocumentPrintFields],error){
 actor,err:=j.actor(ctx,r.Header());if err!=nil{return nil,err}
 o,err:=assignedOrder(ctx,j.db,actor,r.Msg.OrderId,"");if err!=nil{return nil,err}
 entry,err:=j.documents.CertificateVersion(ctx,o.ServiceID,o.VersionID);if err!=nil{return nil,err}
 fields,err:=j.documents.PrintFields(ctx,entry);if err!=nil{return nil,err}
 return connect.NewResponse(fields),nil
}

func (o localOrder) progress()storage.CertificateProgress{
 return storage.CertificateProgress{TaskUUID:o.TaskUUID,Author:o.Author,ID:o.ID,ServiceID:o.ServiceID,VersionID:o.VersionID,DeliveryMethod:o.DeliveryMethod,ReadyAt:o.ReadyAt,IssuedAt:o.IssuedAt,CancelReason:o.CancelReason}
}
func (j *certificateJournal) update(ctx context.Context, actor access.Applicant,id int64, pickup bool, change func(*gorm.DB,*localOrder)error)(*api.CertificateOrderEntry,error){
 var order localOrder
 err:=j.db.WithContext(ctx).Transaction(func(tx *gorm.DB)error{
 if id<=0 {return journalError(connect.CodeInvalidArgument,"Некорректный номер заказа")}
 var taskID int64
 if err:=tx.Table("task_certificate_orders").Select("task_id").Where("id=?",id).Row().Scan(&taskID);err!=nil{return journalError(connect.CodeNotFound,"Заказ недоступен")}
 var locked int64
 if err:=tx.Raw("SELECT id FROM tasks WHERE id=? AND completed_at IS NULL FOR UPDATE",taskID).Row().Scan(&locked);err!=nil{return journalError(connect.CodeFailedPrecondition,"Заявка закрыта")}
 var err error
 if pickup {err=journalRows(tx).Where("o.id=? AND o.author=?",id,actor.ID).Take(&order).Error} else {order,err=assignedOrder(ctx,tx,actor,id,"")}
 if err!=nil{return journalError(connect.CodePermissionDenied,"Нет доступа к заказу")}
 if order.CancelReason!="" || order.IssuedAt!=nil {return journalError(connect.CodeFailedPrecondition,"Заказ закрыт")}
 return change(tx,&order)
 })
 if err!=nil{return nil,err}
 return order.entry(),nil
}
func (j *certificateJournal) CertificatePrint(ctx context.Context,r *connect.Request[api.CertificatePrintRequest])(*connect.Response[api.CertificatePrintResponse],error){
 actor,err:=j.actor(ctx,r.Header());if err!=nil{return nil,err}
 var content []byte
 result,err:=j.update(ctx,actor,r.Msg.Id,false,func(tx *gorm.DB,o *localOrder)error{
 if r.Msg.VersionId!=0 && r.Msg.VersionId!=o.VersionID {return journalError(connect.CodeInvalidArgument,"Неверная версия шаблона")}
 profile,err:=j.resolver.DocumentProfile(ctx,o.Author,true);if err!=nil{return err}
 employee,err:=j.resolver.DocumentEmployee(ctx,actor.ID);if err!=nil{return err}
 now:=time.Now().UTC()
 first:=o.ReadyAt==nil
 manual:=r.Msg.Manual
 if first {o.RegisteredAt=&now;o.ReadyAt=&now;o.PreparedBy=actor.FullName} else {
 manual=&structpb.Struct{}
 if err:=json.Unmarshal(o.Manual,manual);err!=nil{return err}
 }
 employee["registry.number"]=strconv.FormatInt(o.ID,10)
 employee["registry.date"]=o.RegisteredAt.In(j.location).Format("02.01.2006")
 employee["order.copies"]=strconv.Itoa(int(o.Copies))
 content,err=j.documents.GenerateCertificate(ctx,o.ServiceID,o.VersionID,profile,manual,employee,false)
 if err!=nil{return err}
 if !first{return nil}
 data,err:=json.Marshal(manual.AsMap());if err!=nil{return err}
 if err:=tx.Table("task_certificate_orders").Where("id=?",o.ID).Updates(map[string]any{"registered_at":now,"ready_at":now,"prepared_by":actor.FullName,"manual":string(data)}).Error;err!=nil{return err}
 return storage.NewTaskStorage(tx).ApplyCertificateProgress(ctx,o.progress())
 })
 if err!=nil{return nil,err}
 return connect.NewResponse(&api.CertificatePrintResponse{Order:result,FileName:"Справка.pdf",Content:content}),nil
}

func (j *certificateJournal) issue(ctx context.Context,r *connect.Request[api.CertificateIssueRequest],pickup bool)(*connect.Response[api.CertificateIssueResponse],error){
 actor,err:=j.actor(ctx,r.Header());if err!=nil{return nil,err}
 result,err:=j.update(ctx,actor,r.Msg.Id,pickup,func(tx *gorm.DB,o *localOrder)error{
 if o.ReadyAt==nil || o.DeliveryMethod!="paper" {return journalError(connect.CodeFailedPrecondition,"Справка ещё не готова к выдаче")}
 now:=time.Now().UTC()
 o.IssuedAt=&now;o.IssuedBy=actor.FullName
 if err:=tx.Table("task_certificate_orders").Where("id=?",o.ID).Updates(map[string]any{"issued_at":now,"issued_by":actor.FullName}).Error;err!=nil{return err}
 event:=o.progress();event.PickupActor=actor.ID
 return storage.NewTaskStorage(tx).ApplyCertificateProgress(ctx,event)
 })
 if err!=nil{return nil,err}
 return connect.NewResponse(&api.CertificateIssueResponse{Order:result}),nil
}
func(j *certificateJournal)CertificateIssue(ctx context.Context,r *connect.Request[api.CertificateIssueRequest])(*connect.Response[api.CertificateIssueResponse],error){return j.issue(ctx,r,false)}
func(j *certificateJournal)CertificateConfirmPickup(ctx context.Context,r *connect.Request[api.CertificateIssueRequest])(*connect.Response[api.CertificateIssueResponse],error){return j.issue(ctx,r,true)}

func (j *certificateJournal) CertificateCancel(ctx context.Context,r *connect.Request[api.CertificateCancelRequest])(*connect.Response[api.CertificateCancelResponse],error){
 actor,err:=j.actor(ctx,r.Header());if err!=nil{return nil,err}
 reason:=strings.TrimSpace(r.Msg.Reason)
 if reason=="" || len([]rune(reason))>500{return nil,journalError(connect.CodeInvalidArgument,"Укажите причину отказа до 500 символов")}
 result,err:=j.update(ctx,actor,r.Msg.Id,false,func(tx *gorm.DB,o *localOrder)error{
 now:=time.Now().UTC()
 o.CancelReason=reason
 if err:=tx.Table("task_certificate_orders").Where("id=?",o.ID).Update("cancel_reason",reason).Error;err!=nil{return err}
 event:=o.progress();event.RefusedAt=&now
 return storage.NewTaskStorage(tx).ApplyCertificateProgress(ctx,event)
 })
 if err!=nil{return nil,err}
 return connect.NewResponse(&api.CertificateCancelResponse{Order:result}),nil
}
