// Package richtext turns Markdown into lines with a few styles, which is what chat apps know.
package richtext

import (
	"html"
	"regexp"
	"strconv"
	"strings"

	"github.com/yuin/goldmark"
	"github.com/yuin/goldmark/extension"

	"github.com/yuin/goldmark/ast"
	extast "github.com/yuin/goldmark/extension/ast"
	"github.com/yuin/goldmark/renderer"
	"github.com/yuin/goldmark/text"
	"github.com/yuin/goldmark/util"
)

// Markdown is the kind people and assistants write: GitHub's.
var Markdown = goldmark.New(goldmark.WithExtensions(extension.GFM), goldmark.WithRendererOptions(renderer.WithNodeRenderers(util.Prioritized(blocksOfHTML{}, 100))))

// blocksOfHTML writes only their text, where goldmark leaves out all of it.
type blocksOfHTML struct{}

func (blocksOfHTML) RegisterFuncs(to renderer.NodeRendererFuncRegisterer) {
	to.Register(ast.KindHTMLBlock, func(w util.BufWriter, source []byte, n ast.Node, entering bool) (ast.WalkStatus, error) {
		if text := textOf(n.(*ast.HTMLBlock), source); entering && text != "" {
			w.WriteString("<p>" + strings.ReplaceAll(html.EscapeString(text), "\n", "<br>\n") + "</p>\n")
		}
		return ast.WalkContinue, nil
	})
}

func textOf(n *ast.HTMLBlock, source []byte) string {
	raw := string(n.Lines().Value(source))
	if n.HasClosure() {
		raw += string(n.ClosureLine.Value(source))
	}
	return WithoutTags(raw)
}

var (
	unseen = regexp.MustCompile(`(?is)<!--.*?-->|<(style|script|head)\b.*?</(style|script|head)>`)
	breaks = regexp.MustCompile(`(?i)<(br|/p|/div|/tr|/li|/h[1-6])\b[^>]*>`)
	tags   = regexp.MustCompile(`(?s)<[^>]*>`)
	blanks = regexp.MustCompile(`\n\s*\n\s*`)
)

// WithoutTags is the text that HTML shows.
func WithoutTags(rich string) string {
	rich = unseen.ReplaceAllString(rich, "")
	rich = tags.ReplaceAllString(breaks.ReplaceAllString(rich, "\n"), "")
	return strings.TrimSpace(blanks.ReplaceAllString(html.UnescapeString(rich), "\n\n"))
}

type Line struct {
	Kind   string // "", "heading", "bullet", "ordered", "quote" or "code"
	Number string
	Indent int
	Spans  []Span
}

type Span struct {
	Text               string
	Bold, Italic, Code bool
	Link               string
}

// Lines takes Markdown apart.
func Lines(source string) []Line {
	w := &liner{source: []byte(source)}
	w.blocks(Markdown.Parser().Parse(text.NewReader(w.source)), Line{})
	return w.out
}

type liner struct {
	source []byte
	out    []Line
}

// blocks writes what is in a block. "as" is how its first line looks.
func (w *liner) blocks(parent ast.Node, as Line) {
	for n := parent.FirstChild(); n != nil; n = n.NextSibling() {
		if n.PreviousSibling() != nil {
			if parent.Kind() == ast.KindDocument {
				w.out = append(w.out, Line{})
			}
			if parent.Kind() == ast.KindListItem {
				as.Kind = "" // only the first line of an item has its mark
			}
		}
		switch n := n.(type) {
		case *ast.Heading:
			w.text(n, Line{Kind: "heading"})
		case *ast.List:
			indent := 0
			if parent.Kind() == ast.KindListItem {
				indent = as.Indent + 1
			}
			number := max(n.Start, 1)
			for item := n.FirstChild(); item != nil; item = item.NextSibling() {
				kind := "bullet"
				if n.IsOrdered() {
					kind = "ordered"
				}
				w.blocks(item, Line{Kind: kind, Number: strconv.Itoa(number), Indent: indent})
				number++
			}
		case *ast.Blockquote:
			w.blocks(n, Line{Kind: "quote"})
		case *ast.FencedCodeBlock, *ast.CodeBlock:
			for i := range n.Lines().Len() {
				at := n.Lines().At(i)
				w.out = append(w.out, Line{Kind: "code", Spans: []Span{{Text: strings.TrimRight(string(at.Value(w.source)), "\r\n")}}})
			}
		case *extast.Table:
			for row := n.FirstChild(); row != nil; row = row.NextSibling() {
				l := Line{}
				for cell := row.FirstChild(); cell != nil; cell = cell.NextSibling() {
					if cell.PreviousSibling() != nil {
						l.Spans = append(l.Spans, Span{Text: " | "})
					}
					l.Spans = append(l.Spans, w.spans(cell, Span{Bold: row.Kind() == extast.KindTableHeader})...)
				}
				w.out = append(w.out, l)
			}
		case *ast.HTMLBlock:
			if text := textOf(n, w.source); text != "" {
				for line := range strings.SplitSeq(text, "\n") {
					l := as
					l.Spans = []Span{{Text: strings.TrimSpace(line)}}
					w.out = append(w.out, l)
					if as.Kind != "quote" {
						as.Kind = ""
					}
				}
			}
		case *ast.ThematicBreak:
		default:
			w.text(n, as)
		}
	}
}

// text writes a paragraph: a line for each line it has.
func (w *liner) text(n ast.Node, as Line) {
	for _, s := range w.spans(n, Span{}) {
		if s.Text == "\n" {
			w.out = append(w.out, as)
			if as.Kind != "quote" {
				as.Kind = ""
			}
			as.Spans = nil
			continue
		}
		as.Spans = append(as.Spans, s)
	}
	w.out = append(w.out, as)
}

func (w *liner) spans(parent ast.Node, as Span) (out []Span) {
	add := func(text string, s Span) {
		if text != "" {
			s.Text = text
			out = append(out, s)
		}
	}
	for n := parent.FirstChild(); n != nil; n = n.NextSibling() {
		s := as
		switch n := n.(type) {
		case *ast.Text:
			add(string(n.Value(w.source)), s)
			if n.SoftLineBreak() || n.HardLineBreak() {
				add("\n", Span{})
			}
		case *ast.String:
			add(string(n.Value), s)
		case *ast.CodeSpan:
			s.Code = true
			for _, part := range w.spans(n, s) {
				add(strings.ReplaceAll(part.Text, "\n", " "), s)
			}
		case *ast.Emphasis:
			if n.Level == 2 {
				s.Bold = true
			} else {
				s.Italic = true
			}
			out = append(out, w.spans(n, s)...)
		case *ast.Link:
			s.Link = string(n.Destination)
			out = append(out, w.spans(n, s)...)
		case *ast.AutoLink:
			s.Link = string(n.URL(w.source))
			add(string(n.Label(w.source)), s)
		case *ast.Image:
			s.Link = string(n.Destination)
			out = append(out, w.spans(n, s)...)
		case *extast.TaskCheckBox:
			if n.IsChecked {
				add("[x] ", s)
			} else {
				add("[ ] ", s)
			}
		case *ast.RawHTML:
			for i := range n.Segments.Len() {
				at := n.Segments.At(i)
				add(string(at.Value(w.source)), s)
			}
		default:
			out = append(out, w.spans(n, s)...)
		}
	}
	return out
}
