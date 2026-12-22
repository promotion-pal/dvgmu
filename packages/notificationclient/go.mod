module fesmu/notificationclient

go 1.26.4

require (
	connectrpc.com/connect v1.20.0
	fesmu/contract v0.0.0
)

require google.golang.org/protobuf v1.36.11 // indirect

replace fesmu/contract => ../go
