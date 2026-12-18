package main

import (
	"bufio"
	"context"
	"fmt"
	"net/mail"
	"os"
	"strconv"
	"strings"
	"time"

	"connectrpc.com/connect"
	authservice "dvgmu/auth"
	mdmclient "dvgmu/auth/internal/clients/mdm"
	"dvgmu/auth/internal/config"
	"dvgmu/auth/internal/storage"
	"fesmu/contract/interservice"
	mdmenum "fesmu/contract/mdm/enum"
	mdmservice "fesmu/contract/mdm/service"
	"fesmu/contract/mdm/service/serviceconnect"
	"github.com/pressly/goose/v3"
	"golang.org/x/crypto/bcrypt"
)

func main() {
	values, err := readInput(bufio.NewReader(os.Stdin))
	if err != nil {
		fatal(err)
	}
	userID, err := strconv.ParseInt(values[0], 10, 64)
	if err != nil || userID <= 0 {
		fatal(fmt.Errorf("ID пользователя MDM должен быть положительным числом"))
	}
	password := values[1]
	if len(password) < 8 {
		fatal(fmt.Errorf("пароль должен содержать не менее 8 символов"))
	}

	cfg := config.Load()
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	mdmRPC := serviceconnect.NewUserServiceClient(
		interservice.NewHTTPClient(5*time.Second),
		cfg.MDMURL,
		interservice.GRPCOption(),
	)
	mdm := mdmclient.New(mdmRPC, cfg.MDMInternalToken)
	user, err := mdm.MDMUserEntityByID(ctx, userID)
	if err != nil {
		fatal(fmt.Errorf("пользователь MDM с ID %d недоступен: %w", userID, err))
	}
	if user.GetStatus() != mdmenum.UserStatus_USER_STATUS_ACTIVE {
		fatal(fmt.Errorf("пользователь MDM с ID %d отсутствует или неактивен", userID))
	}
	email := strings.ToLower(strings.TrimSpace(user.GetEmail()))
	if email != "" {
		address, err := mail.ParseAddress(email)
		if err != nil || address.Address != email {
			fatal(fmt.Errorf("у пользователя MDM с ID %d не задан корректный email", userID))
		}
	}

	passwordHash, err := bcrypt.GenerateFromPassword([]byte(password), bcrypt.DefaultCost)
	if err != nil {
		fatal(fmt.Errorf("не удалось обработать пароль: %w", err))
	}
	db, err := storage.Open(cfg.Database)
	if err != nil {
		fatal(fmt.Errorf("открыть базу Auth: %w", err))
	}
	sqlDB, err := db.DB()
	if err != nil {
		fatal(err)
	}
	defer sqlDB.Close()
	if err := goose.SetDialect("postgres"); err != nil {
		fatal(err)
	}
	goose.SetBaseFS(authservice.MigrationsFS)
	goose.SetTableName("goose_db_version_auth")
	if err := goose.Up(sqlDB, "db/migrations"); err != nil {
		fatal(fmt.Errorf("применить миграции Auth: %w", err))
	}

	identity := &storage.AuthIdentity{
		MDMUserID:    userID,
		Subject:      fmt.Sprintf("auth-user-%d", userID),
		Email:        optionalEmail(email),
		PasswordHash: string(passwordHash),
	}
	store := storage.NewIdentityStore(db)
	if err := store.Upsert(context.Background(), identity); err != nil {
		fatal(fmt.Errorf("сохранить учетные данные: %w", err))
	}
	request := connect.NewRequest(&mdmservice.StudentFetchByUserIDRequest{UserId: userID})
	interservice.SetInternalServiceToken(request.Header(), cfg.MDMInternalToken)
	students, err := mdmRPC.StudentFetchByUserID(context.Background(), request)
	if err != nil {
		fatal(fmt.Errorf("получить зачетные книжки пользователя: %w", err))
	}
	aliases := make([]string, 0, len(students.Msg.GetStudents()))
	for _, student := range students.Msg.GetStudents() {
		aliases = append(aliases, student.GetRecordBook())
	}
	if err := store.ReplaceAliases(context.Background(), userID, aliases); err != nil {
		fatal(fmt.Errorf("сохранить логины по зачетным книжкам: %w", err))
	}
	fmt.Printf("Данные для входа сохранены: MDM ID=%d, email=%s\n", userID, email)
}

func optionalEmail(email string) *string {
	if email == "" {
		return nil
	}
	return &email
}

func readInput(reader *bufio.Reader) ([2]string, error) {
	var values [2]string
	for i, label := range []string{"ID пользователя MDM", "Пароль"} {
		value, err := reader.ReadString('\n')
		if err != nil && len(value) == 0 {
			return values, fmt.Errorf("не удалось прочитать %s", label)
		}
		values[i] = strings.TrimRight(value, "\r\n")
	}
	return values, nil
}

func fatal(err error) {
	fmt.Fprintln(os.Stderr, err)
	os.Exit(1)
}
