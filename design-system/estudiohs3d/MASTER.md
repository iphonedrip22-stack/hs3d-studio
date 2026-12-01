# Design System Master File

> **LOGIC:** When building a specific page, first check `design-system/pages/[page-name].md`.
> If that file exists, its rules **override** this Master file.
> If not, strictly follow the rules below.

---

**Project:** EstudioHS3D
**Generated:** 2026-12-01 10:25:53
**Category:** Video Streaming/OTT

---

## Global Rules

### Color Palette

| Role | Hex | CSS Variable |
|------|-----|--------------|
| Primary | `#0F0F23` | `--color-primary` |
| On Primary | `#FFFFFF` | `--color-on-primary` |
| Secondary | `#1E1B4B` | `--color-secondary` |
| On Secondary | `#FFFFFF` | `--color-on-secondary` |
| Accent/CTA | `#E11D48` | `--color-accent` |
| On Accent/CTA | `#FFFFFF` | `--color-on-accent` |
| Background | `#000000` | `--color-background` |
| Foreground | `#F8FAFC` | `--color-foreground` |
| Card | `#0C0C0D` | `--color-card` |
| Card Foreground | `#F8FAFC` | `--color-card-foreground` |
| Muted | `#181818` | `--color-muted` |
| Muted Foreground | `#94A3B8` | `--color-muted-foreground` |
| Border | `#312E81` | `--color-border` |
| Destructive | `#EF4444` | `--color-destructive` |
| On Destructive | `#000000` | `--color-on-destructive` |
| Ring | `#FFFFFF` | `--color-ring` |

**Color Notes:** Cinema dark + play red

### Typography

- **Heading Font:** Inter
- **Body Font:** Inter
- **Mood:** dark, cinematic, technical, precision, clean, premium, developer, professional, high-end utility
- **Google Fonts:** [Inter + Inter](https://fonts.googleapis.com/css2?family=Inter:wght@300;400;500;600;700&display=swap)

**CSS Import:**
```css
@import url('https://fonts.googleapis.com/css2?family=Inter:wght@300;400;500;600;700&display=swap');
```

### Spacing Variables

| Token | Value | Usage |
|-------|-------|-------|
| `--space-xs` | `4px` / `0.25rem` | Tight gaps |
| `--space-sm` | `8px` / `0.5rem` | Icon gaps, inline spacing |
| `--space-md` | `16px` / `1rem` | Standard padding |
| `--space-lg` | `24px` / `1.5rem` | Section padding |
| `--space-xl` | `32px` / `2rem` | Large gaps |
| `--space-2xl` | `48px` / `3rem` | Section margins |
| `--space-3xl` | `64px` / `4rem` | Hero padding |

### Shadow Depths

| Level | Value | Usage |
|-------|-------|-------|
| `--shadow-sm` | `0 1px 2px rgba(0,0,0,0.05)` | Subtle lift |
| `--shadow-md` | `0 4px 6px rgba(0,0,0,0.1)` | Cards, buttons |
| `--shadow-lg` | `0 10px 15px rgba(0,0,0,0.1)` | Modals, dropdowns |
| `--shadow-xl` | `0 20px 25px rgba(0,0,0,0.15)` | Hero images, featured cards |

---

## Component Specs

### Buttons

```css
/* Primary Button */
.btn-primary {
  background: #E11D48;
  color: #FFFFFF;
  padding: 12px 24px;
  border-radius: 8px;
  font-weight: 600;
  transition: all 200ms ease;
  cursor: pointer;
}

.btn-primary:hover {
  opacity: 0.9;
  transform: translateY(-1px);
}

/* Secondary Button */
.btn-secondary {
  background: transparent;
  color: #F8FAFC;
  border: 2px solid #0F0F23;
  padding: 12px 24px;
  border-radius: 8px;
  font-weight: 600;
  transition: all 200ms ease;
  cursor: pointer;
}
```

### Cards

```css
.card {
  background: #000000;
  border-radius: 12px;
  padding: 24px;
  box-shadow: var(--shadow-md);
  transition: all 200ms ease;
  cursor: pointer;
}

.card:hover {
  box-shadow: var(--shadow-lg);
  transform: translateY(-2px);
}
```

### Inputs

```css
.input {
  padding: 12px 16px;
  border: 1px solid #E2E8F0;
  border-radius: 8px;
  font-size: 16px;
  transition: border-color 200ms ease;
}

.input:focus {
  border-color: #0F0F23;
  outline: none;
  box-shadow: 0 0 0 3px #0F0F2320;
}
```

### Modals

```css
.modal-overlay {
  background: rgba(0, 0, 0, 0.5);
  backdrop-filter: blur(4px);
}

.modal {
  background: white;
  border-radius: 16px;
  padding: 32px;
  box-shadow: var(--shadow-xl);
  max-width: 500px;
  width: 90%;
}
```

---

## Style Guidelines

**Style:** Dark Mode (OLED)

**Keywords:** Dark theme, low light, high contrast, deep black, midnight blue, eye-friendly, OLED, night mode, power efficient

**Best For:** Night-mode apps, coding platforms, entertainment, eye-strain prevention, OLED devices, low-light

**Key Effects:** Minimal glow (text-shadow: 0 0 10px), dark-to-light transitions, low white emission, high readability, visible focus

### Page Pattern

**Pattern Name:** Hero-Centric Design

- **Conversion Strategy:** One primary CTA. Let the hero dominate the initial viewport without hiding the next content cue. Use a static hero and non-pulsing CTA when reduced motion is requested; provide video controls. Pause hero media offscreen/hidden and keep the final hero message and CTA static under reduced motion.
- **CTA Placement:** Hero dominant (center/bottom) + Sticky nav CTA
- **Section Order:** Full-bleed Hero (headline + visual) > Single value prop strip > Key benefit or proof > Primary CTA

---

## Anti-Patterns (Do NOT Use)

- ❌ Static layout
- ❌ Slow video player

### Additional Forbidden Patterns

- ❌ **Emojis as icons** — Use SVG icons (Heroicons, Lucide, Simple Icons)
- ❌ **Missing cursor:pointer** — All clickable elements must have cursor:pointer
- ❌ **Layout-shifting hovers** — Avoid scale transforms that shift layout
- ❌ **Low contrast text** — Maintain 4.5:1 minimum contrast ratio
- ❌ **Instant state changes** — Always use transitions (150-300ms)
- ❌ **Invisible focus states** — Focus states must be visible for a11y

---

## Pre-Delivery Checklist

Before delivering any UI code, verify:

- [ ] No emojis used as icons (use SVG instead)
- [ ] All icons from consistent icon set (Heroicons/Lucide)
- [ ] `cursor-pointer` on all clickable elements
- [ ] Hover states with smooth transitions (150-300ms)
- [ ] Light mode: text contrast 4.5:1 minimum
- [ ] Focus states visible for keyboard navigation
- [ ] `prefers-reduced-motion` respected
- [ ] Responsive: 375px, 768px, 1024px, 1440px
- [ ] No content hidden behind fixed navbars
- [ ] No horizontal scroll on mobile

---

## Adaptação ao Estúdio HS 3D (redesign-1201) — ESTA SEÇÃO MANDA

O gerador (search.py, categoria "Video Streaming/OTT", estilo **Dark Mode (OLED)**) foi rodado com a consulta
"video content production approval dashboard dark studio". Do resultado adotamos o **estilo** (escuro, alto contraste,
brilho mínimo, foco visível, transições 150–300 ms) e o **checklist**. NÃO adotamos a paleta azul-meia-noite nem a fonte
Inter do Google Fonts, por três motivos: (1) a CSP do painel (`style-src 'self'`, sem fontes externas) bloquearia o
Google Fonts; (2) o dono acabou de aprovar as cores do Hoje (vermelho/verde) e da sala escura; (3) trocar a paleta
inteira seria um tema paralelo — o guia pede reaproveitar os tokens semânticos.

### Página
Painel de trabalho (não é landing): rail de navegação à esquerda (barra inferior no celular), coluna principal
(Estúdio: Desenho/Roteiro/Contas) e coluna da direita na ordem **Hoje → Números → Fila** (ordem aprovada, fixa).

### Fontes (2 famílias, sem download)
- Títulos/números: `--disp` = Avenir Next Condensed → Arial Narrow → Roboto Condensed → sans-serif.
- Texto/UI: `--txt` = Avenir Next → Segoe UI → system-ui → sans-serif.
- **Escala de tamanhos (px):** 12 · 13 · 14 · 16 · 20 · 24 · 32 · 48 · 64 · 80
  (`--t-xs` 12, `--t-sm` 13, `--t-md` 14, `--t-base` 16, `--t-lg` 20, `--t-xl` 24, `--t-2xl` 32, `--t-3xl` 48,
  `--t-4xl` 64, `--t-5xl` 80). **Mínimo 12px** em qualquer texto. Pesos: 400 / 600 / 700.
- Altura de linha: títulos 1.1, texto 1.5.

### Espaçamento
- **Escala:** 4 · 8 · 16 · 24 · 32 · 48 · 64 (`--space-xs`…`--space-3xl`; aliases `--s-1`, `--s-2`, `--s-4`…`--s-8`).
- Exceção documentada: `--s-3` = 12px fica **só** nos componentes aprovados pelo dono em 01/12 (carrossel do Hoje,
  itens do Hoje, Fila compacta), para não mudar a geometria aprovada. Fora deles, 12 vira 16 (ou 8).

### Cores (contraste medido contra os fundos `--breu` #170f12, `--sup-1` #1c1115, `--veludo` #24141a, `--sup-3` #2e1a21)
| Papel | Token | Hex | Contraste mínimo medido |
|---|---|---|---|
| Fundo | `--breu` | #170f12 | — |
| Superfície | `--veludo` | #24141a | — |
| Texto | `--luz` | #f6ead0 | 13.7:1 |
| Texto secundário | `--fosco` | #bba892 | 7.1:1 |
| Texto terciário | `--apagado` | **#a68d92** (era #8a7176, 3.66–4.22:1, reprovava) | 5.3:1 |
| Ação/acento | `--tung` | #f0a93a | 8.1:1 |
| Sucesso / postado | `--ok` | #a5d6a0 | 9.9:1 |
| Erro / não postado | `--erro` | #ff97a6 | 7.9:1 |
| Borda de campo (não-texto, 3:1) | `--borda-campo` | #906676 | ≥3:1 |
Cores dos canais (`--curioso`, `--zeca`, `--iasm`) e das redes (`--yt`, `--ig`, `--tt`) continuam, todas ≥5.3:1.
`--cortina` (#b3293f) só como fundo/borda decorativa, nunca como cor de texto (2.6–3.0:1).

### Raio e sombra (únicos)
- Raio: `--r-1` 4px (detalhes pequenos), `--r-2` **8px (padrão de cards, campos, botões retangulares)**,
  `--r-3` 12px (painéis grandes), `--r-pill` 999px (chips/pílulas), 50% só para círculos.
- Sombra: `--e-1` (painel) e `--e-2` (menu/flutuante). Nada de sombra avulsa nova.

### Estados
- Todo clicável: `cursor:pointer`; hover com transição 150–200 ms (cor/borda, sem `scale` que mexe o layout).
- Foco: `:focus-visible` com contorno 2px `--tung` + offset 3px em tudo (inclusive campos e selects).
- `prefers-reduced-motion: reduce` desliga animações e transições.
- Desabilitado: opacidade .4 + `cursor:not-allowed`.

### Ícones
SVG inline (traço 1.8–2px, estilo Lucide). Sem emoji como ícone.

### Preservado sem mudança de geometria (ordem do dono, 01/12)
Ordem Hoje → Números → Fila; Fila com lista máx. 220px e linha de resumo; cards de canal do Hoje 228px de altura,
rolagem interna e carrossel com setas; itens do Hoje vermelhos (`rgba(255,151,166,.22)` + borda 1.5px) quando não
postados e verdes (`rgba(165,214,160,.24)`) quando postados; "vago" sem pintura.
