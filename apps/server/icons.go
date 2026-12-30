package main

import (
	"cmp"
	"context"
	"log"
	"math"
	"net/url"
	"os"
	"path/filepath"
	"regexp"
	"slices"
	"strconv"
	"strings"
	"time"

	"platform/db"
)

// What something looks like in a list: the logo of the service it is about, or a drawing that says what it does.

// glyphs are the drawings, by their name in Lucide, each with how words about its subject begin, in English and Spanish.
// The web has the same names in shared/glyphs.ts.
var glyphs = []struct{ name, words string }{
	{"mail", "mail email inbox newsletter correo"},
	{"calendar", "calendar meeting schedule appointment holiday vacation reunion calendario agenda vacacion cita"},
	{"message-circle", "chat message conversation mensaje"},
	{"phone", "phone call telefono llamada"},
	{"languages", "translat language idioma traduc"},
	{"file-text", "document report summary memo proposal offer template documento informe resumen propuesta oferta plantilla"},
	{"pen-line", "write writing draft copy blog article text style tone escrib redact articulo texto estilo"},
	{"spell-check", "proofread grammar spelling correct ortograf gramatica corregir"},
	{"notebook-pen", "note minutes nota acta apunte"},
	{"book-open", "handbook guide manual wiki knowledge policy guia politica conocimiento"},
	{"graduation-cap", "train course learn teach onboarding lesson curso aprend ensen formacion"},
	{"table", "spreadsheet excel csv table hoja tabla"},
	{"chart-column", "chart analytic metric kpi dashboard statistic grafic metrica analisis estadistic"},
	{"trending-up", "sales growth forecast revenue venta crecimiento prevision"},
	{"calculator", "calculat math budget cost calcul presupuesto coste"},
	{"receipt", "invoice receipt expense factura recibo gasto"},
	{"banknote", "payment payroll salary money bank pago nomina salario dinero banco"},
	{"piggy-bank", "saving ahorro"},
	{"scale", "legal law contract compliance contrato abogado ley normativa"},
	{"shield-check", "security privacy audit risk seguridad privacidad auditoria riesgo"},
	{"key-round", "password access permission contrasena acceso permiso"},
	{"code", "code program developer script software codigo programa"},
	{"bug", "bug error debug test fallo prueba"},
	{"git-branch", "pull request merge review commit repository repositorio"},
	{"database", "database sql query data datos consulta"},
	{"server", "server deploy infrastructure devops servidor despliegue infraestructura"},
	{"terminal", "terminal command shell comando"},
	{"globe", "web website seo browser internet sitio"},
	{"search", "search research find investiga busca"},
	{"newspaper", "news press noticia prensa"},
	{"megaphone", "marketing campaign advert announcement social campana anuncio publicidad"},
	{"presentation", "presentation slide deck pitch presentacion diapositiva"},
	{"image", "image photo picture imagen foto"},
	{"palette", "design brand color logo diseno marca"},
	{"video", "video film pelicula"},
	{"mic", "audio podcast transcri voice voz"},
	{"music", "music song musica cancion"},
	{"users", "team people candidate recruit hiring employee staff equipo persona candidato contrata empleado"},
	{"user-round-check", "interview evaluat performance feedback entrevista evalua desempeno"},
	{"handshake", "customer client partner deal negotiat cliente socio acuerdo negocia"},
	{"headset", "support helpdesk ticket complaint soporte atencion queja incidencia"},
	{"star", "review rating testimonial resena valoracion"},
	{"list-checks", "checklist task todo project lista tarea proyecto"},
	{"clipboard-list", "form survey request formulario encuesta solicitud"},
	{"target", "goal objective okr strategy objetivo meta estrategia"},
	{"lightbulb", "idea brainstorm innovat"},
	{"brain", "think decision analy pensar"},
	{"workflow", "workflow process automat integration proceso flujo integracion"},
	{"alarm-clock", "reminder deadline recordatorio plazo"},
	{"shopping-cart", "shop order purchase ecommerce tienda pedido compra"},
	{"package", "product stock inventory supplier producto inventario proveedor"},
	{"truck", "shipping delivery logistic envio entrega logistica"},
	{"factory", "manufactur production factory fabrica produccion"},
	{"wrench", "repair maintenance install fix reparacion mantenimiento instala"},
	{"building", "office building property real estate oficina edificio inmueble"},
	{"plane", "travel trip flight viaje vuelo"},
	{"hotel", "hotel booking accommodation reserva alojamiento"},
	{"map", "map route itinerary address mapa ruta itinerario direccion"},
	{"car", "car vehicle parking coche vehiculo"},
	{"utensils", "food recipe restaurant menu comida receta restaurante"},
	{"heart-pulse", "health medical wellbeing salud medic bienestar"},
	{"leaf", "environment sustainab climate energy ambiente sostenib clima energia"},
	{"sun", "weather tiempo meteo"},
	{"gift", "gift event party regalo evento fiesta"},
	{"tag", "price discount label precio descuento etiqueta"},
	{"folder", "file folder archive archivo carpeta"},
	{"microscope", "science lab experiment ciencia laboratorio"},
	{"bot", "assistant bot asistente"},
}

// noGlyph is for what says nothing we know.
const noGlyph = "glyph:sparkles"

func isGlyph(name string) bool {
	return "glyph:"+name == noGlyph || slices.ContainsFunc(glyphs, func(g struct{ name, words string }) bool { return g.name == name })
}

var plainLetters = strings.NewReplacer("á", "a", "é", "e", "í", "i", "ó", "o", "ú", "u", "ü", "u", "ñ", "n")

// wellKnown are services whose name is no common word, so that finding it in a text is enough.
var wellKnown = regexp.MustCompile(`\b(github|gitlab|bitbucket|google (?:drive|docs|sheets|slides|calendar|chat|meet|maps|analytics|ads)|gmail|slack|clickup|jira|confluence|trello|asana|airtable|figma|hubspot|salesforce|zendesk|shopify|wordpress|dropbox|whatsapp|telegram|linkedin|youtube|instagram|facebook|paypal|mailchimp|grafana|postgresql|kubernetes|microsoft teams)\b`)

// guessIcon goes by the words alone, until a model has chosen, and when none can.
func (c Config) guessIcon(title, about string) string {
	text := plainLetters.Replace(strings.ToLower(title + " " + about))
	if logo := c.logoOf(wellKnown.FindString(text)); logo != "" {
		return logo
	}
	best, most := noGlyph, 0
	words := notSlug.Split(text, -1)
	inTitle := len(notSlug.Split(plainLetters.Replace(strings.ToLower(title))+" x", -1)) - 1 // without the x, which stands for what follows
	for _, g := range glyphs {
		score := 0
		for _, begins := range strings.Fields(g.words) {
			for n, word := range words {
				// A short beginning is a whole word: "car" is not "care".
				if word == begins || len(begins) > 3 && strings.HasPrefix(word, begins) {
					score++
					if n < inTitle {
						score += 2
					}
				}
			}
		}
		if score > most {
			best, most = "glyph:"+g.name, score
		}
	}
	return best
}

// logoOf finds the logo of a service by its name. They are files of the web.
func (c Config) logoOf(name string) string {
	name = notSlug.ReplaceAllString(strings.ToLower(name), "")
	if name == "" || len(name) > 60 {
		return ""
	}
	if _, err := os.Stat(filepath.Join(c.WebDir, "assets/logos", name+".svg")); err != nil {
		return ""
	}
	return "logo:" + name
}

var inBrackets = regexp.MustCompile(`\s*\(.*\)`)

// logoFor is that of a connection: by one of its names, or by where it is, such as linear in mcp.linear.app.
func (c Config) logoFor(address string, names ...string) string {
	for _, name := range names {
		if logo := cmp.Or(c.logoOf(name), c.logoOf(inBrackets.ReplaceAllString(name, ""))); logo != "" {
			return logo
		}
	}
	at, err := url.Parse(address)
	if err != nil {
		return ""
	}
	parts := strings.Split(at.Hostname(), ".")
	if len(parts) < 2 {
		return ""
	}
	return c.logoOf(parts[len(parts)-2])
}

// topics are what the Marketplace can be browsed by. What fits none is in "Other".
var topics = []string{"Writing", "Data", "Marketing and sales", "Customers", "People", "Finance and legal", "Operations", "Development"}

const noTopic = "Other"

const iconRules = `Choose the topic and the icon of a skill or an automation of an assistant. Answer only with JSON: {"topic": "", "service": "", "icon": ""}
topic: the part of a company's work that it is for, by its purpose and not by its tool, written as in this list. "Other" if none fits:
Writing (texts, documents, translation, design), Data (numbers, reports, dashboards), Marketing and sales (campaigns, SEO, offers), Customers (support, service, complaints), People (hiring, training, feedback, onboarding), Finance and legal (invoices, budgets, contracts, insurance), Operations (planning, suppliers, meetings, tasks, daily work), Development (software, code, servers)
service: the outside product that it mainly works with, by its usual name, such as "GitHub" or "Google Drive". Empty if there is none, if there are several, or if it is only an example.
icon: the one that fits best what it does, from this list and written the same: `

// iconFrom turns what a model answered into an icon that exists, or nothing.
func (c Config) iconFrom(service, icon string) string {
	if logo := c.logoOf(service); logo != "" {
		return logo
	}
	if icon = strings.TrimSpace(icon); isGlyph(icon) {
		return "glyph:" + icon
	}
	return ""
}

// pickIcon has a small model choose, once, an icon and a topic for something without them. It counts for that person's
// spending. If it does not work, the words decide, and it is tried again with the next version or when the server starts.
func (a *App) pickIcon(ctx context.Context, user db.User, item int64, title, about string) error {
	_, err, _ := a.icons.Do(strconv.FormatInt(item, 10), func() (any, error) { return nil, a.askIcon(ctx, user, item, title, about) })
	return err
}

func (a *App) askIcon(ctx context.Context, user db.User, item int64, title, about string) error {
	now, err := a.q.Item(ctx, item)
	if err != nil || now.Icon != "" && now.Topic != "" { // someone may have been here just before
		return err
	}
	ctx, cancel := context.WithTimeout(ctx, time.Minute)
	defer cancel()
	names := make([]string, len(glyphs))
	for n, g := range glyphs {
		names[n] = g.name
	}
	provider, model, err := a.smallest(ctx, user)
	if err != nil {
		return err
	}
	var out struct{ Topic, Service, Icon string }
	if err := a.askModel(ctx, provider, user, model, iconRules+strings.Join(names, ", "), map[string]string{"name": title, "about": about}, &out); err != nil {
		return err
	}
	topic := noTopic
	if slices.Contains(topics, out.Topic) {
		topic = out.Topic
	}
	return a.q.SetIcon(ctx, db.SetIconParams{ID: item, Icon: cmp.Or(now.Icon, a.iconFrom(out.Service, out.Icon), a.guessIcon(title, about)), Topic: topic})
}

// smallest is the cheapest model of those that the person may use, for what any of them can do.
func (a *App) smallest(ctx context.Context, user db.User) (Provider, string, error) {
	p, models, err := a.allowedNow(ctx, user)
	if err != nil {
		return p, "", err
	}
	known, err := a.offeredBy(ctx, p)
	if err != nil {
		return p, "", err
	}
	best, least := models[0], math.Inf(1)
	for _, m := range known {
		// A model that chooses another one says -1, because its price is not known.
		if input, output := m.prices(); input >= 0 && output >= 0 && slices.Contains(models, m.ID) && input+output < least {
			best, least = m.ID, input+output
		}
	}
	return p, best, nil
}

// pickIcons tries again those for which none could be chosen. After several of an author in a row fail, it
// leaves out the rest of theirs, because they would too.
func (a *App) pickIcons(ctx context.Context) {
	list, err := a.q.WithoutIcon(ctx)
	if err != nil {
		log.Println("icons:", err)
		return
	}
	failed := map[int64]int{} // by author
	for _, i := range list {
		if failed[i.AuthorID] == 3 {
			continue
		}
		user, err := a.q.User(ctx, i.AuthorID)
		if err == nil {
			err = a.pickIcon(ctx, user, i.ID, i.Title, i.Description)
		}
		if err == nil {
			failed[i.AuthorID] = 0
			continue
		}
		log.Println("icons:", err)
		failed[i.AuthorID]++
	}
}
