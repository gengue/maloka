// Package docker speaks to the engine's own HTTP interface; the few calls needed do not justify its client library.
package docker

import (
	"bytes"
	"context"
	"encoding/binary"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net"
	"net/http"
	"slices"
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

// Refused says whether the engine answered with one of these.
func Refused(err error, statuses ...int) bool {
	e, ok := errors.AsType[Error](err)
	return ok && slices.Contains(statuses, e.Status)
}

// Missing says whether what was asked for does not exist.
func Missing(err error) bool { return Refused(err, http.StatusNotFound) }

// unlessMissing is for what is fine without the thing that was asked for.
func unlessMissing(err error) error {
	if Missing(err) {
		return nil
	}
	return err
}

// Remove deletes something, if it is there.
func (d *Client) Remove(ctx context.Context, path string) error {
	return unlessMissing(d.Do(ctx, "DELETE", path, nil, nil))
}

// Stop turns a container off, if there is one. It has so many seconds to end by itself.
func (d *Client) Stop(ctx context.Context, container string, seconds int) error {
	return unlessMissing(d.Do(ctx, "POST", fmt.Sprintf("/containers/%s/stop?t=%d", container, seconds), nil, nil))
}

func (d *Client) Exists(ctx context.Context, path string) (bool, error) {
	err := d.Do(ctx, "GET", path, nil, nil)
	return err == nil, unlessMissing(err)
}

// Container is what the engine says of one.
type Container struct {
	Name, Image string
	State       struct{ Running bool }
	Config      struct {
		Image  string
		Labels map[string]string
	}
}

func (d *Client) Inspect(ctx context.Context, container string) (found Container, err error) {
	err = d.Do(ctx, "GET", "/containers/"+container+"/json", nil, &found)
	return found, err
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
	return d.open(ctx, method, path, body, false)
}

// open can ask for a connection of which both ways stay open.
func (d *Client) open(ctx context.Context, method, path string, body any, both bool) (io.ReadCloser, error) {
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
	if both {
		req.Header.Set("Connection", "Upgrade")
		req.Header.Set("Upgrade", "tcp")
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
	var out bytes.Buffer
	err := d.Pipe(ctx, container, folder, nil, &out, command...)
	if err != nil {
		return nil, err
	}
	return out.Bytes(), nil
}

// Pipe runs a command in a container that is on, with what it reads, if anything, and where it writes. The command has to
// know by itself when it has read enough, as tar does.
func (d *Client) Pipe(ctx context.Context, container, folder string, in io.Reader, out io.Writer, command ...string) error {
	var made struct{ ID string }
	if err := d.Do(ctx, "POST", "/containers/"+container+"/exec",
		map[string]any{"Cmd": command, "WorkingDir": folder, "AttachStdin": in != nil, "AttachStdout": true, "AttachStderr": true}, &made); err != nil {
		return err
	}
	said, err := d.open(ctx, "POST", "/exec/"+made.ID+"/start", map[string]any{}, in != nil)
	if err != nil {
		return err
	}
	defer context.AfterFunc(ctx, func() { said.Close() })()
	defer said.Close()
	fed := make(chan error, 1)
	if in != nil {
		to, ok := said.(io.Writer)
		if !ok {
			return errors.New("docker does not take anything for " + command[0])
		}
		go func() {
			_, err := io.Copy(to, in)
			if err != nil {
				said.Close() // or the command would wait for the rest
			}
			fed <- err
		}()
	}
	var wrong bytes.Buffer
	if err := Split(said, out, &wrong); err != nil {
		select {
		case why := <-fed:
			err = errors.Join(err, why)
		default:
		}
		return errors.Join(err, ctx.Err())
	}
	var ended struct{ ExitCode int }
	if err := d.Do(ctx, "GET", "/exec/"+made.ID+"/json", nil, &ended); err != nil {
		return err
	}
	if ended.ExitCode != 0 {
		return fmt.Errorf("%s: %s", command[0], bytes.TrimSpace(wrong.Bytes()))
	}
	return nil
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
