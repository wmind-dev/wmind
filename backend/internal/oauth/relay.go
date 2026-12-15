package oauth

import (
	"crypto/rand"
	"crypto/sha256"
	"encoding/base32"
	"encoding/base64"
	"strings"
)

func RelayRandom() string           { return secret() }
func RelayHash(value string) string { return hashSecret(value) }
func IsRelaySecret(value string) bool {
	raw, err := base64.RawURLEncoding.DecodeString(value)
	return err == nil && len(raw) == 32 && base64.RawURLEncoding.EncodeToString(raw) == value
}
func PairCode() string {
	var code [5]byte
	rand.Read(code[:])
	return base32.StdEncoding.WithPadding(base32.NoPadding).EncodeToString(code[:])
}
func ValidPair(code string) bool {
	return len(code) == 8 && strings.IndexFunc(code, func(c rune) bool { return !(c >= 'A' && c <= 'Z' || c >= '2' && c <= '7') }) < 0
}
func RelayProof(verifier string) string {
	hash := sha256.Sum256([]byte(verifier))
	return base64.RawURLEncoding.EncodeToString(hash[:])
}
