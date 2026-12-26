// Package docker speaks to the engine's own HTTP interface; the few calls needed do not justify its client library.
package docker

import (
	"bytes"
	"context"
	"encoding/binary"
	"encoding/json"
	"fmt"
	"io"
	"net"
	"net/http"
)

// Client is a connection to one engine.
type Client struct{ HTTP *http.Client }

// New connects to the engine of this server.
func New() *Client {
	return &Client{&http.Client{Transport: &http.Transport{DialContext: func(ctx context.Context, _, _ string) (net.Conn, error) {
		return (&net.Dialer{}).DialContext(ctx, "unix", "/var/run/docker.sock")
	}}}}
}

// Error is what the engine answers when it refuses.
type Error struct {
	Status  int
	Message string
}

func (e Error) Error() string { return fmt.Sprintf("docker %d: %s", e.Status, e.Message) }

// Missing says whether what was asked for does not exist.
func Missing(err error) bool {
	e, ok := err.(Error)
	return ok && e.Status == http.StatusNotFound
}

// Do makes a call and reads its answer into out, if there is one.
func (d *Client) Do(ctx context.Context, method, path string, body, out any) error {
	answer, err := d.Open(ctx, method, path, body)
	if err != nil {
		return err
	}
	defer answer.Close()
	if out != nil {
		return json.NewDecoder(answer).Decode(out)
	}
	return nil
}

// Open makes a call whose answer is read bit by bit. A body that is a Reader is sent as a tar.
func (d *Client) Open(ctx context.Context, method, path string, body any) (io.ReadCloser, error) {
	content, tarred := body.(io.Reader)
	if !tarred {
		raw, err := json.Marshal(body)
		if err != nil {
			return nil, err
		}
		content = bytes.NewReader(raw)
	}
	req, err := http.NewRequestWithContext(ctx, method, "http://docker/v1.47"+path, content)
	if err != nil {
		return nil, err
	}
	req.Header.Set("Content-Type", "application/json")
	if tarred {
		req.Header.Set("Content-Type", "application/x-tar")
	}
	res, err := d.HTTP.Do(req)
	if err != nil {
		return nil, err
	}
	if res.StatusCode >= 400 {
		defer res.Body.Close()
		var e struct{ Message string }
		json.NewDecoder(res.Body).Decode(&e)
		return nil, Error{res.StatusCode, e.Message}
	}
	return res.Body, nil
}

// Run gives what a command writes in a container that is on.
func (d *Client) Run(ctx context.Context, container, folder string, command ...string) ([]byte, error) {
	var made struct{ ID string }
	if err := d.Do(ctx, "POST", "/containers/"+container+"/exec",
		map[string]any{"Cmd": command, "WorkingDir": folder, "AttachStdout": true, "AttachStderr": true}, &made); err != nil {
		return nil, err
	}
	said, err := d.Open(ctx, "POST", "/exec/"+made.ID+"/start", map[string]any{})
	if err != nil {
		return nil, err
	}
	defer said.Close()
	var out, wrong bytes.Buffer
	if err := Split(said, &out, &wrong); err != nil {
		return nil, err
	}
	var ended struct{ ExitCode int }
	if err := d.Do(ctx, "GET", "/exec/"+made.ID+"/json", nil, &ended); err != nil {
		return nil, err
	}
	if ended.ExitCode != 0 {
		return nil, fmt.Errorf("%s: %s", command[0], bytes.TrimSpace(wrong.Bytes()))
	}
	return out.Bytes(), nil
}

// Split takes apart what a container writes. Docker sends both outputs in pieces, each after which one it is and how long.
func Split(said io.Reader, out, wrong io.Writer) error {
	for head := make([]byte, 8); ; {
		if _, err := io.ReadFull(said, head); err == io.EOF {
			return nil
		} else if err != nil {
			return err
		}
		to := out
		if head[0] == 2 {
			to = wrong
		}
		if _, err := io.CopyN(to, said, int64(binary.BigEndian.Uint32(head[4:]))); err != nil {
			return err
		}
	}
}
