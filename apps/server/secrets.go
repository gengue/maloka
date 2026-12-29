package main

import (
	"crypto/aes"
	"crypto/cipher"
	"crypto/hmac"
	"crypto/sha256"
	"encoding/base64"
	"encoding/json"
	"fmt"
)

// Keys and other secrets are sealed before they are written down.

func (c Config) aead() cipher.AEAD {
	key := sha256.Sum256([]byte("connectors:" + c.Secret))
	block, _ := aes.NewCipher(key[:])
	sealer, _ := cipher.NewGCMWithRandomNonce(block)
	return sealer
}

func (c Config) seal(v any, about string) []byte {
	raw, _ := json.Marshal(v)
	return c.aead().Seal(nil, nil, raw, []byte(about))
}

func (c Config) unseal(sealed []byte, about string, v any) error {
	raw, err := c.aead().Open(nil, nil, sealed, []byte(about))
	if err != nil {
		return err
	}
	return json.Unmarshal(raw, v)
}

// sealText is seal for addresses and cookies.
func (a *App) sealText(v any, about string) string {
	return base64.RawURLEncoding.EncodeToString(a.seal(v, about))
}

func (a *App) unsealText(text, about string, v any) error {
	raw, err := base64.RawURLEncoding.DecodeString(text)
	if err != nil {
		return err
	}
	return a.unseal(raw, about, v)
}

// mac makes passes that need not be stored: only this installation can derive them again.
func (c Config) mac(about string) string {
	mac := hmac.New(sha256.New, []byte(c.Secret))
	mac.Write([]byte(about))
	return base64.RawURLEncoding.EncodeToString(mac.Sum(nil))
}

// What a sealed value is about is part of it, so one cannot stand in for another.
func ofCompany(connector int64) string    { return fmt.Sprintf("connector:%d", connector) }
func ofSource(connector int64) string     { return fmt.Sprintf("source:%d", connector) }
func ofPerson(connector, id int64) string { return fmt.Sprintf("connection:%d:%d", connector, id) }
