package main

import (
	"log"
	"os"
	"strconv"
	"strings"
	"time"
)

type Config struct {
	Product, DatabaseURL                 string
	AppURL                               string
	WebDir                               string // our build of T3 Code's web
	Subnet                               int    // environments live in 10.<Subnet>.0.0/16
	TimeZone                             string // the one routines run in
	Issuer, ClientID, ClientSecret       string
	Domains, Admins, Owners              []string
	Images                               []string // environment images; the first is the default
	Runtime                              string   // "runsc" for gVisor, empty for Docker's default
	Prefix                               string   // names of everything created in Docker
	SharedVolume, SharedDir              string
	Models                               []string // allowed models with OpenRouter, until an administrator changes them; the first is the default
	Secret, OpenRouterKey, OpenRouterURL string
	GoogleURL, GoogleChatURL, ClickUpURL string        // other addresses only for tests
	SlackURL, GmailURL                   string        // the same
	OpenAIURL, AnthropicURL, GeminiURL   string        // and these
	ModelsDevURL                         string        // where the prices of their models are
	Idle                                 time.Duration // after which an environment is turned off even with memory to spare
	FreeMemory                           int           // % of the server's memory to keep free, turning off what nobody uses
	Normal                               Size          // until an administrator changes it
	Restic                               []string      // the variables of the backup program; none without backups
	GoogleKey                            []byte        // to write the copies in Google Cloud Storage
	BackupHour                           int           // of the day, in TimeZone
	SMTPURL, EmailFrom                   string        // to write to people by email
	AppsURL                              string        // where T3 Code's own apps connect, with a * for each account
	AppsOn                               int           // apps made by assistants that can be on at a time
	AppsUSD                              float64       // what the AI of each of them can cost in a day
	ConnectionsDir                       string        // definition files of the integrations this company starts with
	PublicLinks                          bool          // people may share with anyone who has the link
	Installers                           string        // the folder with the app for people's own computers
	TrySidebars                          []string      // who can choose between three sidebars, until one of them stays
}

func loadConfig() Config {
	get := func(name, fallback string) string {
		if v := os.Getenv(name); v != "" {
			return v
		}
		if fallback == "" {
			log.Fatalf("%s is not set", name)
		}
		return fallback
	}
	list := func(v string) []string {
		return strings.FieldsFunc(v, func(r rune) bool { return r == ',' || r == ' ' })
	}
	number := func(name, fallback string, low, high int) int {
		n, err := strconv.Atoi(get(name, fallback))
		if err != nil || n < low || n > high {
			log.Fatalf("%s must be a number from %d to %d", name, low, high)
		}
		return n
	}
	c := Config{
		Product: get("PRODUCT_NAME", "Maloka"), DatabaseURL: get("DATABASE_URL", ""),
		AppURL: strings.TrimSuffix(get("APP_URL", ""), "/"), WebDir: get("WEB_DIR", "/web"), Subnet: number("SUBNET", "213", 0, 255), TimeZone: get("TIME_ZONE", "UTC"),
		Issuer: get("OIDC_ISSUER", ""), ClientID: get("OIDC_CLIENT_ID", ""), ClientSecret: get("OIDC_CLIENT_SECRET", ""),
		Domains: list(strings.ToLower(get("ALLOWED_DOMAINS", ""))), Admins: list(strings.ToLower(get("ADMIN_EMAILS", ""))),
		Owners: list(strings.ToLower(os.Getenv("OWNER_EMAILS"))),
		Images: list(get("ENVIRONMENT_IMAGES", "")), Runtime: os.Getenv("ENVIRONMENT_RUNTIME"),
		Prefix: get("PREFIX", "workspace"), SharedVolume: get("SHARED_VOLUME", ""), SharedDir: get("SHARED_DIR", "/shared"),
		Models: list(os.Getenv("MODELS")), Secret: get("APP_SECRET", ""), OpenRouterKey: os.Getenv("OPENROUTER_API_KEY"),
		OpenRouterURL: get("OPENROUTER_URL", "https://openrouter.ai"),
		OpenAIURL:     get("OPENAI_URL", "https://api.openai.com"), AnthropicURL: get("ANTHROPIC_URL", "https://api.anthropic.com"),
		GeminiURL: get("GEMINI_URL", "https://generativelanguage.googleapis.com"), ModelsDevURL: get("MODELS_DEV_URL", "https://models.dev"),
		GoogleURL: get("GOOGLE_URL", "https://accounts.google.com"), GoogleChatURL: get("GOOGLE_CHAT_URL", "https://chat.googleapis.com"),
		GmailURL:   get("GMAIL_URL", "https://gmail.googleapis.com"),
		ClickUpURL: get("CLICKUP_URL", "https://api.clickup.com"), SlackURL: get("SLACK_URL", "https://slack.com"),
		Idle:    time.Duration(number("IDLE_MINUTES", "600", 1, 10_000)) * time.Minute,
		SMTPURL: os.Getenv("SMTP_URL"), EmailFrom: os.Getenv("EMAIL_FROM"),
		PublicLinks: os.Getenv("PUBLIC_LINKS") == "yes", Installers: os.Getenv("INSTALLERS_DIR"), ConnectionsDir: os.Getenv("CONNECTIONS_DIR"),
		AppsURL:     strings.TrimSuffix(os.Getenv("APPS_URL"), "/"),
		TrySidebars: list(strings.ToLower(os.Getenv("TRY_SIDEBARS"))),
	}
	if len(c.Owners) == 0 { // someone has to be able to name administrators
		c.Owners = c.Admins
	}
	c.FreeMemory = number("MEMORY_FREE_PERCENT", "15", 0, 90)
	c.Normal = Size{number("ENVIRONMENT_MEMORY_GB", "4", 2, maxMemory), number("ENVIRONMENT_CPUS", "2", 1, maxCPUs), number("HOME_GB", "20", 1, maxFiles)}
	c.BackupHour = number("BACKUP_HOUR", "3", 0, 23)
	c.Restic = resticVariables(os.Environ())
	c.GoogleKey = backupKey(os.Getenv("GOOGLE_BACKUP_KEY"))
	c.AppsOn = number("APPS_AT_ONCE", "20", 2, 1000)
	c.AppsUSD = float64(number("APPS_AI_DAILY_USD", "1", 0, 10_000))
	// On one's own computer every name under localhost already leads here.
	if port, ok := strings.CutPrefix(c.AppURL, "http://localhost"); ok && c.AppsURL == "" {
		c.AppsURL = "http://*.localhost" + port
	}
	if c.AppsURL != "" && strings.Count(c.AppsURL, "*") != 1 {
		log.Fatal("APPS_URL needs one *, like https://*.apps.example.com")
	}
	if c.SMTPURL != "" && !strings.Contains(c.EmailFrom, "@") {
		log.Fatal("EMAIL_FROM is not set")
	}
	if len(c.Secret) < 32 {
		log.Fatal("APP_SECRET needs at least 32 characters")
	}
	return c
}
