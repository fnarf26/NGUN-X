package services

import (
	"bytes"
	"encoding/binary"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"sync/atomic"
	"testing"
)

func TestNativeMessagingInvocationDetection(t *testing.T) {
	if !IsNativeMessagingInvocation([]string{"ngun-x.exe", "chrome-extension://nenjkjnecookmgfcmnplbapojpbfljfa/"}) {
		t.Fatal("expected chrome-extension:// arg to be detected")
	}
	if !IsNativeMessagingInvocation([]string{"ngun-x.exe", `C:\Users\x\AppData\Roaming\NGUN-X\com.ngunx.bridge.firefox.json`, "ngunx-bridge@ngunx.local"}) {
		t.Fatal("expected firefox native host args to be detected")
	}
	if IsNativeMessagingInvocation([]string{"ngun-x.exe"}) {
		t.Fatal("normal launch must not be treated as native messaging")
	}
}

func TestNativeMessagingHostSpawnsAndReplies(t *testing.T) {
	var alive atomic.Bool
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path == "/api/v1/health" && alive.Load() {
			w.WriteHeader(http.StatusOK)
			_, _ = w.Write([]byte(`{"status":"ok"}`))
			return
		}
		http.Error(w, "offline", http.StatusServiceUnavailable)
	}))
	defer srv.Close()

	var inBuf bytes.Buffer
	reqBody := []byte(`{"action":"ensure_running"}`)
	_ = binary.Write(&inBuf, binary.LittleEndian, uint32(len(reqBody)))
	inBuf.Write(reqBody)

	var outBuf bytes.Buffer
	spawned := false
	err := runNativeMessagingHostIO(&inBuf, &outBuf, srv.URL, func() error {
		spawned = true
		alive.Store(true)
		return nil
	})
	if err != nil {
		t.Fatalf("runNativeMessagingHostIO failed: %v", err)
	}
	if !spawned {
		t.Fatal("expected spawnFn to be called when bridge offline")
	}

	var respLen uint32
	if err := binary.Read(&outBuf, binary.LittleEndian, &respLen); err != nil {
		t.Fatalf("read response length: %v", err)
	}
	var resp struct {
		OK     bool   `json:"ok"`
		Bridge string `json:"bridge"`
	}
	if err := json.Unmarshal(outBuf.Bytes()[:respLen], &resp); err != nil {
		t.Fatalf("unmarshal response: %v", err)
	}
	if !resp.OK {
		t.Fatalf("expected ok=true, got %+v", resp)
	}
}
