package domain

import (
	"fmt"
	"io"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	"strconv"
	"strings"
	"syscall"
	"time"

	"server-manager/backend/internal/model"
)

func Render(domains []model.Domain) string {
	var b strings.Builder
	for _, d := range domains {
		// Without a certificate on disk, serve plain HTTP so nginx -t passes
		// and certbot can complete; the TLS block is rendered once the cert exists.
		if d.TLS && certExists(d.Hostname) {
			// HTTP -> HTTPS redirect
			fmt.Fprintf(&b, `server {
    listen 80;
    server_name %s;

    location /.well-known/acme-challenge/ {
        root %s;
    }

    location / {
        return 301 https://$host$request_uri;
    }
}

`, d.Hostname, AcmeWebroot)
			fmt.Fprintf(&b, `server {
    listen 443 ssl;
    server_name %s;

    ssl_certificate /etc/letsencrypt/live/%s/fullchain.pem;
    ssl_certificate_key /etc/letsencrypt/live/%s/privkey.pem;
`, d.Hostname, d.Hostname, d.Hostname)
			if _, err := os.Stat("/etc/letsencrypt/options-ssl-nginx.conf"); err == nil {
				b.WriteString("    include /etc/letsencrypt/options-ssl-nginx.conf;\n")
			} else {
				b.WriteString("    ssl_protocols TLSv1.2 TLSv1.3;\n    ssl_session_cache shared:le_nginx_SSL:10m;\n    ssl_session_timeout 1440m;\n    ssl_prefer_server_ciphers off;\n")
			}
			if _, err := os.Stat("/etc/letsencrypt/ssl-dhparams.pem"); err == nil {
				b.WriteString("    ssl_dhparam /etc/letsencrypt/ssl-dhparams.pem;\n")
			}
			fmt.Fprintf(&b, `
    location / {
        proxy_pass http://127.0.0.1:%d;
        proxy_http_version 1.1;
        proxy_set_header Host $host;
        proxy_set_header Upgrade $http_upgrade;
        proxy_set_header Connection "upgrade";
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
    }
}
`, d.UpstreamPort)
			continue
		}
		fmt.Fprintf(&b, `server {
    listen 80;
    server_name %s;

    location /.well-known/acme-challenge/ {
        root %s;
    }

    location / {
        proxy_pass http://127.0.0.1:%d;
        proxy_http_version 1.1;
        proxy_set_header Host $host;
        proxy_set_header Upgrade $http_upgrade;
        proxy_set_header Connection "upgrade";
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
    }
}
`, d.Hostname, AcmeWebroot, d.UpstreamPort)
	}
	return b.String()
}

// AcmeWebroot is where HTTP-01 challenge files are served from (port 80 blocks).
// It lives under /etc/letsencrypt because that directory is bind-mounted from
// the host (compose.nginx.yaml), so the host nginx and the panel's certbot see
// the same files.
const AcmeWebroot = "/etc/letsencrypt/webroot"

func certExists(hostname string) bool {
	_, err := os.Stat(filepath.Join("/etc/letsencrypt/live", hostname, "fullchain.pem"))
	return err == nil
}

func SitePath(available, stack string) string {
	return filepath.Join(available, stack)
}

type Result struct {
	Nginx      bool     `json:"nginx"`
	TLS        bool     `json:"tls"`
	Cloudflare bool     `json:"cloudflare"`
	Warnings   []string `json:"warnings,omitempty"`
}

func ApplyNginx(available, enabled, stack string, domains []model.Domain) error {
	if len(domains) > 0 {
		if err := hostNginxConnected(); err != nil {
			return err
		}
	}
	path := SitePath(available, stack)
	link := filepath.Join(enabled, stack)
	if len(domains) == 0 {
		_ = os.Remove(link)
		_ = os.Remove(path)
		return reloadNginx()
	}
	return SaveSite(available, enabled, stack, Render(domains))
}

// ReadSite returns the current nginx site config of a stack ("" if none).
func ReadSite(available, stack string) (string, error) {
	b, err := os.ReadFile(SitePath(available, stack))
	if err != nil {
		if os.IsNotExist(err) {
			return "", nil
		}
		return "", err
	}
	return string(b), nil
}

// SaveSite writes the site config, validates it with `nginx -t` (restoring the
// previous version on failure) and reloads nginx.
func SaveSite(available, enabled, stack, next string) error {
	if err := hostNginxConnected(); err != nil {
		return err
	}
	path := SitePath(available, stack)
	link := filepath.Join(enabled, stack)
	if err := os.MkdirAll(available, 0o755); err != nil {
		return err
	}
	if err := os.MkdirAll(enabled, 0o755); err != nil {
		return err
	}
	prev, _ := os.ReadFile(path)
	if err := os.WriteFile(path, []byte(next), 0o644); err != nil {
		return err
	}
	if _, err := os.Lstat(link); err == nil {
		_ = os.Remove(link)
	}
	if err := os.Symlink(path, link); err != nil && !os.IsExist(err) {
		return err
	}
	if err := testNginx(); err != nil {
		if len(prev) > 0 {
			_ = os.WriteFile(path, prev, 0o644)
		} else {
			_ = os.Remove(path)
			_ = os.Remove(link)
		}
		return err
	}
	return reloadNginx()
}

// hostNginxConnected verifies the panel really shares the host's nginx. In the
// container the host nginx is only reachable through the compose.nginx.yaml
// overlay (bind mounts + pid: host). Without it, configs would be written into
// the container only and silently never reach the host.
func hostNginxConnected() error {
	pidFile := os.Getenv("NGINX_PID")
	if pidFile == "" {
		return nil
	}
	hint := "host nginx is not connected to the panel; start the panel with: docker compose -f compose.yaml -f compose.nginx.yaml up -d --build"
	b, err := os.ReadFile(pidFile)
	if err != nil {
		return fmt.Errorf("%s (cannot read %s: %v)", hint, pidFile, err)
	}
	pid, err := strconv.Atoi(strings.TrimSpace(string(b)))
	if err != nil || pid <= 0 {
		return fmt.Errorf("%s (%s is empty or invalid; is the host nginx running?)", hint, pidFile)
	}
	if _, err := os.Stat(filepath.Join("/proc", strconv.Itoa(pid))); err != nil {
		return fmt.Errorf("%s (nginx pid %d is not visible; missing pid: host or nginx not running)", hint, pid)
	}
	return nil
}

func testNginx() error {
	cmd := exec.Command("nginx", "-t")
	out, err := cmd.CombinedOutput()
	if err != nil {
		return fmt.Errorf("nginx -t: %s", strings.TrimSpace(string(out)))
	}
	return nil
}

func reloadNginx() error {
	if pidFile := os.Getenv("NGINX_PID"); pidFile != "" {
		if err := sighup(pidFile); err == nil {
			return nil
		}
	}
	out, err := exec.Command("nginx", "-s", "reload").CombinedOutput()
	if err == nil {
		return nil
	}
	out2, err2 := exec.Command("systemctl", "reload", "nginx").CombinedOutput()
	if err2 == nil {
		return nil
	}
	// Empty/stale pid file: nginx is not running. Remove the stale pid file
	// and start it, since the config already passed nginx -t.
	if strings.Contains(string(out), "invalid PID") {
		_ = os.Remove("/run/nginx.pid")
		if out3, err3 := exec.Command("nginx").CombinedOutput(); err3 == nil {
			return nil
		} else if _, errSD := exec.Command("systemctl", "restart", "nginx").CombinedOutput(); errSD == nil {
			return nil
		} else {
			out = out3
		}
	}
	msg := strings.TrimSpace(string(out2))
	if msg == "" {
		msg = strings.TrimSpace(string(out))
	}
	if msg == "" {
		msg = err.Error()
	}
	return fmt.Errorf("%s", msg)
}

func sighup(path string) error {
	b, err := os.ReadFile(path)
	if err != nil {
		return err
	}
	pid, err := strconv.Atoi(strings.TrimSpace(string(b)))
	if err != nil || pid <= 0 {
		return fmt.Errorf("invalid nginx pid")
	}
	proc, err := os.FindProcess(pid)
	if err != nil {
		return err
	}
	return proc.Signal(syscall.SIGHUP)
}

// CheckChallenge writes a test file into the ACME webroot and fetches it over
// plain HTTP via the public hostname, exactly like Let's Encrypt would. The
// returned error explains what answered instead (status, Server header,
// Cloudflare ray id) so misrouting is visible before certbot runs.
func CheckChallenge(hostname string) error {
	dir := filepath.Join(AcmeWebroot, ".well-known", "acme-challenge")
	if err := os.MkdirAll(dir, 0o755); err != nil {
		return err
	}
	token := fmt.Sprintf("sm-check-%d", time.Now().UnixNano())
	path := filepath.Join(dir, token)
	if err := os.WriteFile(path, []byte(token), 0o644); err != nil {
		return err
	}
	defer os.Remove(path)
	client := &http.Client{
		Timeout: 10 * time.Second,
		CheckRedirect: func(*http.Request, []*http.Request) error {
			return http.ErrUseLastResponse
		},
	}
	resp, err := client.Get("http://" + hostname + "/.well-known/acme-challenge/" + token)
	if err != nil {
		return fmt.Errorf("challenge self-check: cannot reach http://%s (%v)", hostname, err)
	}
	defer resp.Body.Close()
	b, _ := io.ReadAll(io.LimitReader(resp.Body, 256))
	if resp.StatusCode == http.StatusOK && strings.TrimSpace(string(b)) == token {
		return nil
	}
	via := resp.Header.Get("Server")
	if ray := resp.Header.Get("CF-RAY"); ray != "" {
		via += " (Cloudflare ray " + ray + ")"
	}
	loc := ""
	if l := resp.Header.Get("Location"); l != "" {
		loc = ", redirects to " + l
	}
	return fmt.Errorf("challenge self-check: http://%s/.well-known/acme-challenge/ answered %d%s from %q instead of the panel's nginx; check that this host's nginx serves %s and that Cloudflare/DNS point to this server",
		hostname, resp.StatusCode, loc, via, AcmeWebroot)
}

// EnsureCert obtains a certificate. With a Cloudflare token it uses DNS-01
// (independent of HTTP routing, works behind the Cloudflare proxy); otherwise
// it falls back to the HTTP-01 webroot challenge.
func EnsureCert(hostname, email, cloudflareToken string) error {
	if certExists(hostname) {
		return nil
	}
	var args []string
	if cloudflareToken != "" {
		creds := "/etc/letsencrypt/cloudflare.ini"
		if err := os.MkdirAll(filepath.Dir(creds), 0o755); err != nil {
			return fmt.Errorf("cannot create %s: %v", filepath.Dir(creds), err)
		}
		if err := os.WriteFile(creds, []byte("dns_cloudflare_api_token = "+cloudflareToken+"\n"), 0o600); err != nil {
			return fmt.Errorf("cannot write %s: %v", creds, err)
		}
		_ = os.Chmod(creds, 0o600)
		args = []string{"certonly", "--dns-cloudflare", "--dns-cloudflare-credentials", creds,
			"--dns-cloudflare-propagation-seconds", "30", "-d", hostname, "--non-interactive", "--agree-tos", "--keep-until-expiring"}
	} else {
		if err := os.MkdirAll(AcmeWebroot, 0o755); err != nil {
			return err
		}
		args = []string{"certonly", "--webroot", "-w", AcmeWebroot, "-d", hostname, "--non-interactive", "--agree-tos", "--keep-until-expiring"}
	}
	if email != "" {
		args = append(args, "-m", email)
	} else {
		args = append(args, "--register-unsafely-without-email")
	}
	cmd := exec.Command("certbot", args...)
	cmd.WaitDelay = 3 * time.Minute
	out, err := cmd.CombinedOutput()
	if err != nil {
		return fmt.Errorf("certbot: %s", strings.TrimSpace(string(out)))
	}
	return nil
}

func ValidHost(host string) bool {
	host = strings.ToLower(strings.TrimSpace(host))
	if len(host) < 3 || len(host) > 253 || strings.Contains(host, "..") {
		return false
	}
	labels := strings.Split(host, ".")
	if len(labels) < 2 {
		return false
	}
	for _, label := range labels {
		if label == "" || len(label) > 63 {
			return false
		}
		for i, r := range label {
			ok := r >= 'a' && r <= 'z' || r >= '0' && r <= '9' || r == '-'
			if !ok {
				return false
			}
			if r == '-' && (i == 0 || i == len(label)-1) {
				return false
			}
		}
	}
	return true
}
