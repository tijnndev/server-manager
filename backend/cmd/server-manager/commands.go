package main

import (
	"bufio"
	"context"
	"database/sql"
	"errors"
	"fmt"
	"io"
	"os"
	"strings"

	"server-manager/backend/internal/store"
)

const usage = `usage:
  server-manager                     start the panel
  server-manager passwd <username>   set a user's password, read from stdin;
                                     ends all of that user's sessions`

// runCommand handles maintenance subcommands that run instead of the server.
func runCommand(conn *sql.DB, args []string) error {
	switch args[0] {
	case "passwd":
		if len(args) != 2 {
			return errors.New(usage)
		}
		return setPassword(conn, args[1], os.Stdin)
	case "help", "-h", "--help":
		fmt.Println(usage)
		return nil
	default:
		return fmt.Errorf("unknown command %q\n%s", args[0], usage)
	}
}

func setPassword(conn *sql.DB, username string, in io.Reader) error {
	line, err := bufio.NewReader(in).ReadString('\n')
	if err != nil && !errors.Is(err, io.EOF) {
		return err
	}
	password := strings.TrimRight(line, "\r\n")
	if len(password) < 8 {
		return errors.New("password must be at least 8 characters (pass it on stdin)")
	}
	ctx := context.Background()
	st := store.New(conn)
	user, _, err := st.UserByUsername(ctx, username)
	if errors.Is(err, store.ErrNotFound) {
		return fmt.Errorf("user %q not found", username)
	}
	if err != nil {
		return err
	}
	if err := st.SetPassword(ctx, user.ID, password, ""); err != nil {
		return err
	}
	st.AddActivity(ctx, 0, "", "user-password", username+" (cli)")
	fmt.Printf("password updated for %s; existing sessions ended\n", username)
	return nil
}
