"""Reproducible 10-slide PPTX + PDF presentation generator for MindMappa (AIC-2027-P02).

Run: python presentation/generate_slides.py
Requires: pip install python-pptx reportlab pillow
Embeds real application screenshots from presentation/screenshots/.
"""
from pathlib import Path
import sys

try:
    from pptx import Presentation
    from pptx.dml.color import RGBColor
    from pptx.enum.shapes import MSO_SHAPE
    from pptx.enum.text import PP_ALIGN
    from pptx.util import Inches, Pt
except ImportError:
    print("python-pptx not installed. Install with: pip install python-pptx")
    sys.exit(1)

try:
    from reportlab.lib.colors import HexColor
    from reportlab.lib.pagesizes import landscape
    from reportlab.lib.units import inch
    from reportlab.pdfgen import canvas as pdf_canvas
    HAS_REPORTLAB = True
except ImportError:
    HAS_REPORTLAB = False

NAVY_HEX = "#0F243E"
TEAL_HEX = "#0D7377"
CTA_HEX = "#C2410C"
SLATE_HEX = "#334155"
MUTED_HEX = "#64748B"
BG_HEX = "#F6F8FA"
CARD_HEX = "#FFFFFF"
BORDER_HEX = "#CBD5E1"

NAVY = RGBColor(0x0F, 0x24, 0x3E)
TEAL = RGBColor(0x0D, 0x73, 0x77)
CTA = RGBColor(0xC2, 0x41, 0x0C)
SLATE = RGBColor(0x33, 0x41, 0x55)
MUTED = RGBColor(0x64, 0x74, 0x8B)
BG = RGBColor(0xF6, 0xF8, 0xFA)
WHITE = RGBColor(0xFF, 0xFF, 0xFF)
SOFT_TEAL = RGBColor(0xE6, 0xF4, 0xF4)

# Slide specs: kind ('title' | 'bullets' | 'arch')
SLIDES = [
    {
        "kind": "title",
        "title": "MindMappa",
        "subtitle": "Academic Intelligence (AIC-2027-P02) — AI Mill Learning Intelligence",
        "author": "Presented by Harsh (harsh371-coder)  |  github.com/harsh371-coder/MindMappa",
        "note": "MindMappa helps teachers see which idea causes trouble, what evidence backs it, and whether their intervention worked — keeping teachers in final control."
    },
    {
        "kind": "bullets",
        "title": "2. Business Problem: Identical Marks Hide Different Needs",
        "bullets": [
            "In a 38-learner class, two students scoring 4/8 can have completely different conceptual blockers.",
            "Aarav (4/8) holds MIS-01: thinks electric current is used up inside a bulb.",
            "Diya (4/8) has GAP-04: understands Ohm's law, cannot rearrange V = I × R.",
            "Teachers lack time to diagnose misconceptions individually across 40+ learners per period.",
            "MindMappa surfaces top class ideas first, links real evidence, and preserves teacher final say."
        ],
        "shot": "presentation/screenshots/01-login.png",
        "notes": "Open with why raw percentage marks fail teachers in real Indian classrooms."
    },
    {
        "kind": "bullets",
        "title": "3. The 38-Learner Workflow (Synthetic Case Study)",
        "bullets": [
            "Fictional Saraswati Vidya Niketan, Nashik — Class 10-B (38 learners, 48 approved items).",
            "8-item diagnostic (15 min) → auto code marking → ≥2 chances & ≥60% flags suspected ideas.",
            "Teacher confirms → idempotent resolver (/assignments/:id/open) creates personal lab/practice UUIDs.",
            "Learner runs Ohm's law lab (A1/A2, 0–6 V) + 3-item MentorMind practice; teacher reviews notebook.",
            "Delayed re-test (18 Dec): 7 of 9 MIS-01 resolve; Meher's illness covered by oral-check override."
        ],
        "shot": "presentation/screenshots/07-learn-map.png",
        "notes": "Clearly note that all school names, learners, and marks are synthetic demo fixtures."
    },
    {
        "kind": "arch",
        "title": "4. System Architecture & Least-Privilege Boundaries",
        "notes": "Modular TypeScript monolith: React/Vite SPA, Fastify API, shared @ai/domain engine, PostgreSQL 16 FORCE RLS, dedicated migrate/seed services, slim prod-deps runtime, SKIP LOCKED worker, and live Groq AI gateway."
    },
    {
        "kind": "bullets",
        "title": "5. Live Product Screens: Class View & LabVerse",
        "bullets": [
            "Class Workspace: leads with ideas & learner counts, resilient if grid fails, tracks assignment completion.",
            "LabVerse (ohm-law v3): prediction lock, 0–6 V bounds, A1/A2 meters, 9.94 Ω reference slope.",
            "Server independently recomputes every reading against pinned seed and blocks tampering (409).",
            "Account management: self-service Change Password + Admin Add Teacher/Student/Staff & Reset Password.",
            "Responsive across 390 px, 768 px, and 1440 px; zero horizontal overflow verified in Playwright."
        ],
        "shot": "presentation/screenshots/02-class-workspace.png",
        "notes": "Walk through the actual captured teacher workspace screenshot."
    },
    {
        "kind": "bullets",
        "title": "6. Live AI Implementation — Verified Groq Integration",
        "bullets": [
            "Provider: Groq OpenAI-compatible API — model openai/gpt-oss-120b (AI_MODE=live, verified 2026-12-31).",
            "40-min draft (ELE-01+02): HTTP 201, valid=true, sources=['S-14','S-22'], 597 in / 934 out, 1,652 ms.",
            "30-min draft (ELE-01): HTTP 201, valid=true, 3 parts, sources=['S-14'] only.",
            "Privacy verified: pii_leak=false (Aarav Kulkarni & 10B-01 scrubbed before outbound call).",
            "Zero-AI gate: ELE-06 returns 422 NO_APPROVED_SOURCE (0 calls). HTTP 404 shows honest manual fallback."
        ],
        "shot": "presentation/screenshots/03-planner.png",
        "notes": "Highlight genuine verified live Groq output, strict source grounding, PII scrubbing, and zero silent mock fallback."
    },
    {
        "kind": "bullets",
        "title": "7. Deterministic Math & Non-Negotiable Safeguards",
        "bullets": [
            "BKT Mastery (AC-M5): prior 0.30, learn 0.15, guess 0.20, slip 0.10 → 0.710 / 0.349 / 0.751 / 0.942.",
            "Mastered requires P ≥ 0.90, ≥ 4 binary checks, and ≥ 2 activity kinds (incl. lab_notebook).",
            "Responses under 3 s saved but excluded from diagnosis; prompt injections earn zero rubric credit.",
            "Grading superseding (1.0 → 0.5 = 0.5) & premature release block (422) prevent score inflation.",
            "Tenant isolation: FORCE RLS + non-owner ai_app role + unassigned 9-A returns 404 + audit event."
        ],
        "shot": "presentation/screenshots/08-labverse.png",
        "notes": "Contrast deterministic rules where accuracy matters vs guarded AI drafting where time matters."
    },
    {
        "kind": "bullets",
        "title": "8. Verified Build, Test & Official Load Results",
        "bullets": [
            "5-workspace build + npm ci + prod-deps slim Docker runtime image (0 devDeps shipped): PASS.",
            "Unit tests: 17 / 17 PASS (0 skipped). Strict integration tests: 13 / 13 PASS (0 skipped).",
            "Official T-24: 400 independent learner accounts, 1 common exam — 400/400 receipts, 0 failures, 0 duplicates.",
            "T-24 latency: 1,798 ms total (≤60 s target), p95 = 170.1 ms (<500 ms target).",
            "Playwright E2E (390/768/1440 px) + full assignment journey + offline exam expiry + clean-install Docker: PASS."
        ],
        "shot": "presentation/screenshots/06-report.png",
        "notes": "Present strictly measured results from real Docker executions."
    },
    {
        "kind": "bullets",
        "title": "9. Expected Business Impact & Pilot Metrics",
        "bullets": [
            "Target teacher outcome: spot top 3 class misconceptions in < 30 seconds after any diagnostic.",
            "Prep-time savings: live AI grounded in school notes drafts 40-min plans in ~1.7 s for teacher review.",
            "Instructional focus: shift remedial time to unresolved learners instead of repeating solved topics.",
            "Proposed pilot KPIs: weekly teacher prep time, re-test mastery share, notebook review turnaround.",
            "Clear separation: synthetic demo counts illustrate workflow — real impact requires a consented pilot."
        ],
        "shot": "presentation/screenshots/11-trainer-skillproof.png",
        "notes": "Frame impact as testable pilot metrics — never invent real-school ROI claims."
    },
    {
        "kind": "bullets",
        "title": "10. Security Hygiene, Limitations & Future Roadmap",
        "bullets": [
            "Docker runtime uses prod-deps (npm ci --omit=dev): vitest, tinypool, playwright excluded from runtime.",
            "Runtime prod-deps audit: 0 critical, 2 high, 2 mod. Full --omit=dev: 0 critical, 3 high, 3 mod (breaking majors deferred).",
            "ClamAV strict scanner available via --profile scanner (local bootstrap uses SCANNER_MODE=mock).",
            "Before real pilot: DPDP/legal review, external security audit, guardian consent workflows.",
            "Roadmap: multi-unit NCERT syllabus packs, Hindi/Marathi AI drafts, offline PWA sync, cloud CI/CD."
        ],
        "shot": "presentation/screenshots/12-admin.png",
        "notes": "Close transparently with security posture and clear next milestones."
    }
]


def wrap_lines(c, text, max_width, font_name, font_size):
    words = text.split()
    lines = []
    cur = ""
    for w in words:
        test = (cur + " " + w).strip()
        if c.stringWidth(test, font_name, font_size) <= max_width:
            cur = test
        else:
            if cur:
                lines.append(cur)
            cur = w
    if cur:
        lines.append(cur)
    return lines


def draw_arch_pptx(slide):
    boxes = [
        (0.65, 2.2, 2.2, 1.3, "Browsers\nTeacher · Learner\n7 Roles (390–1440px)", NAVY),
        (3.35, 2.2, 2.2, 1.3, "React + Vite SPA\nShared @ai/domain\nIndexedDB Outbox", TEAL),
        (6.05, 2.2, 2.35, 1.3, "Fastify REST API\nArgon2id · CSRF · RLS\nAI Gateway (Live/Mock)", NAVY),
        (9.05, 1.35, 3.6, 1.1, "PostgreSQL 16 (FORCE RLS)\nNon-owner ai_app · Audit Log\nDedicated migrate & seed", TEAL),
        (9.05, 2.75, 3.6, 1.1, "Groq Live AI (openai/gpt-oss-120b)\nApproved Sources · PII Scrub\nDaily INR Budget Caps", CTA),
        (9.05, 4.15, 3.6, 1.1, "Private Uploads & Worker\nMagic-Byte / ClamAV Profile\nSKIP LOCKED Async Jobs", NAVY),
    ]
    for x, y, w, h, label, color in boxes:
        shp = slide.shapes.add_shape(MSO_SHAPE.ROUNDED_RECTANGLE, Inches(x), Inches(y), Inches(w), Inches(h))
        shp.fill.solid()
        shp.fill.fore_color.rgb = color
        shp.line.fill.background()
        tf = shp.text_frame
        tf.word_wrap = True
        for i, line in enumerate(label.split("\n")):
            p = tf.paragraphs[0] if i == 0 else tf.add_paragraph()
            p.text = line
            p.alignment = PP_ALIGN.CENTER
            p.font.size = Pt(14 if i == 0 else 11)
            p.font.bold = (i == 0)
            p.font.color.rgb = WHITE

    arrows = [
        (2.88, 2.75, 0.44, 0.22),
        (5.58, 2.75, 0.44, 0.22),
        (8.43, 1.85, 0.58, 0.22),
        (8.43, 3.20, 0.58, 0.22),
        (8.43, 4.55, 0.58, 0.22),
    ]
    for x, y, w, h in arrows:
        arr = slide.shapes.add_shape(MSO_SHAPE.RIGHT_ARROW, Inches(x), Inches(y), Inches(w), Inches(h))
        arr.fill.solid()
        arr.fill.fore_color.rgb = MUTED
        arr.line.fill.background()

    cap = slide.shapes.add_textbox(Inches(0.65), Inches(5.6), Inches(12.0), Inches(0.8))
    cp = cap.text_frame.paragraphs[0]
    cp.text = "Key boundary: multi-stage Dockerfile uses prod-deps (npm ci --omit=dev) — zero devDependencies shipped in the non-root runtime container."
    cp.font.size = Pt(14)
    cp.font.color.rgb = SLATE


def build_pptx(out_path: Path):
    prs = Presentation()
    prs.slide_width = Inches(13.333)
    prs.slide_height = Inches(7.5)
    blank = prs.slide_layouts[6]
    total = len(SLIDES)

    for idx, spec in enumerate(SLIDES):
        slide = prs.slides.add_slide(blank)
        fill = slide.background.fill
        fill.solid()
        fill.fore_color.rgb = NAVY if spec["kind"] == "title" else BG

        if spec["kind"] == "title":
            bar = slide.shapes.add_shape(MSO_SHAPE.RECTANGLE, Inches(0.8), Inches(2.25), Inches(1.4), Inches(0.08))
            bar.fill.solid()
            bar.fill.fore_color.rgb = CTA
            bar.line.fill.background()

            tbox = slide.shapes.add_textbox(Inches(0.8), Inches(2.5), Inches(11.6), Inches(1.3))
            p = tbox.text_frame.paragraphs[0]
            p.text = spec["title"]
            p.font.size = Pt(58)
            p.font.bold = True
            p.font.color.rgb = WHITE

            sbox = slide.shapes.add_textbox(Inches(0.8), Inches(3.85), Inches(11.6), Inches(0.8))
            sp = sbox.text_frame.paragraphs[0]
            sp.text = spec["subtitle"]
            sp.font.size = Pt(22)
            sp.font.color.rgb = SOFT_TEAL

            abox = slide.shapes.add_textbox(Inches(0.8), Inches(5.05), Inches(11.6), Inches(0.6))
            ap = abox.text_frame.paragraphs[0]
            ap.text = spec["author"]
            ap.font.size = Pt(15)
            ap.font.color.rgb = RGBColor(0xCB, 0xD5, 0xE1)

            nbox = slide.shapes.add_textbox(Inches(0.8), Inches(6.1), Inches(11.6), Inches(0.6))
            np = nbox.text_frame.paragraphs[0]
            np.text = spec["note"]
            np.font.size = Pt(13)
            np.font.color.rgb = RGBColor(0x94, 0xA3, 0xB8)
            continue

        bar = slide.shapes.add_shape(MSO_SHAPE.RECTANGLE, Inches(0), Inches(0), Inches(13.333), Inches(1.0))
        bar.fill.solid()
        bar.fill.fore_color.rgb = NAVY
        bar.line.fill.background()

        tb = slide.shapes.add_textbox(Inches(0.6), Inches(0.24), Inches(12.1), Inches(0.55))
        p = tb.text_frame.paragraphs[0]
        p.text = spec["title"]
        p.font.size = Pt(23)
        p.font.bold = True
        p.font.color.rgb = WHITE

        if spec["kind"] == "arch":
            draw_arch_pptx(slide)
        else:
            shot = Path(spec["shot"]) if spec.get("shot") else None
            has_img = shot is not None and shot.exists()
            body_w = Inches(5.85 if has_img else 12.0)
            btb = slide.shapes.add_textbox(Inches(0.6), Inches(1.38), body_w, Inches(5.2))
            btf = btb.text_frame
            btf.word_wrap = True
            for bi, line in enumerate(spec["bullets"]):
                bp = btf.paragraphs[0] if bi == 0 else btf.add_paragraph()
                bp.text = f"•  {line}"
                bp.font.size = Pt(15 if has_img else 18)
                bp.font.color.rgb = SLATE
                bp.space_after = Pt(13)
            if has_img and shot is not None:
                slide.shapes.add_picture(str(shot), Inches(6.75), Inches(1.42), width=Inches(5.95))

        ftb = slide.shapes.add_textbox(Inches(0.6), Inches(6.95), Inches(12.1), Inches(0.35))
        fp = ftb.text_frame.paragraphs[0]
        fp.text = f"MindMappa  |  Academic Intelligence (AIC-2027-P02) — Synthetic Demo Data  |  Slide {idx + 1} of {total}"
        fp.font.size = Pt(10)
        fp.font.color.rgb = MUTED
        slide.notes_slide.notes_text_frame.text = spec.get("notes", "")

    out_path.parent.mkdir(parents=True, exist_ok=True)
    prs.save(str(out_path))
    print(f"Generated {out_path} ({total} slides)")


def build_pdf(out_path: Path):
    if not HAS_REPORTLAB:
        print("reportlab not installed; skipping PDF export.")
        return
    page_w, page_h = landscape((13.333 * inch, 7.5 * inch))
    c = pdf_canvas.Canvas(str(out_path), pagesize=(page_w, page_h))
    total = len(SLIDES)

    for idx, spec in enumerate(SLIDES):
        if spec["kind"] == "title":
            c.setFillColor(HexColor(NAVY_HEX))
            c.rect(0, 0, page_w, page_h, fill=1, stroke=0)
            c.setFillColor(HexColor(CTA_HEX))
            c.rect(0.8 * inch, page_h - 2.35 * inch, 1.4 * inch, 0.08 * inch, fill=1, stroke=0)
            c.setFillColor(HexColor("#FFFFFF"))
            c.setFont("Helvetica-Bold", 54)
            c.drawString(0.8 * inch, page_h - 3.35 * inch, spec["title"])
            c.setFillColor(HexColor("#E6F4F4"))
            c.setFont("Helvetica", 20)
            c.drawString(0.8 * inch, page_h - 4.15 * inch, spec["subtitle"])
            c.setFillColor(HexColor("#CBD5E1"))
            c.setFont("Helvetica", 14)
            c.drawString(0.8 * inch, page_h - 5.15 * inch, spec["author"])
            c.setFillColor(HexColor("#94A3B8"))
            c.setFont("Helvetica", 12)
            c.drawString(0.8 * inch, page_h - 6.15 * inch, spec["note"])
            c.showPage()
            continue

        c.setFillColor(HexColor(BG_HEX))
        c.rect(0, 0, page_w, page_h, fill=1, stroke=0)
        c.setFillColor(HexColor(NAVY_HEX))
        c.rect(0, page_h - 1.0 * inch, page_w, 1.0 * inch, fill=1, stroke=0)
        c.setFillColor(HexColor("#FFFFFF"))
        c.setFont("Helvetica-Bold", 21)
        c.drawString(0.6 * inch, page_h - 0.63 * inch, spec["title"])

        if spec["kind"] == "arch":
            nodes = [
                (0.65, 3.3, 2.2, 1.4, ["Browsers", "Teacher · Learner", "7 Roles (390–1440px)"], NAVY_HEX),
                (3.35, 3.3, 2.2, 1.4, ["React + Vite SPA", "Shared @ai/domain", "IndexedDB Outbox"], TEAL_HEX),
                (6.05, 3.3, 2.35, 1.4, ["Fastify REST API", "Argon2id · CSRF · RLS", "AI Gateway (Live/Mock)"], NAVY_HEX),
                (9.05, 4.9, 3.6, 1.1, ["PostgreSQL 16 (FORCE RLS)", "Non-owner ai_app · Audit Log", "Dedicated migrate & seed"], TEAL_HEX),
                (9.05, 3.45, 3.6, 1.1, ["Groq Live AI (openai/gpt-oss-120b)", "Approved Sources · PII Scrub", "Daily INR Budget Caps"], CTA_HEX),
                (9.05, 2.0, 3.6, 1.1, ["Private Uploads & Worker", "Magic-Byte / ClamAV Profile", "SKIP LOCKED Async Jobs"], NAVY_HEX),
            ]
            for x, y, w, h, lines, col in nodes:
                c.setFillColor(HexColor(col))
                c.roundRect(x * inch, y * inch, w * inch, h * inch, 8, fill=1, stroke=0)
                c.setFillColor(HexColor("#FFFFFF"))
                ly = (y + h - 0.35) * inch
                for li, ln in enumerate(lines):
                    c.setFont("Helvetica-Bold" if li == 0 else "Helvetica", 12 if li == 0 else 10)
                    c.drawCentredString((x + w / 2) * inch, ly, ln)
                    ly -= 0.25 * inch

            # Draw crisp directional arrows between architecture tiers
            c.setStrokeColor(HexColor(MUTED_HEX))
            c.setFillColor(HexColor(MUTED_HEX))
            c.setLineWidth(2)
            arrow_segs = [
                (2.88, 4.00, 3.30, 4.00),
                (5.58, 4.00, 6.00, 4.00),
                (8.43, 4.25, 9.00, 5.45),
                (8.43, 4.00, 9.00, 4.00),
                (8.43, 3.75, 9.00, 2.55),
            ]
            import math
            for x1, y1, x2, y2 in arrow_segs:
                px1, py1, px2, py2 = x1 * inch, y1 * inch, x2 * inch, y2 * inch
                c.line(px1, py1, px2, py2)
                ang = math.atan2(py2 - py1, px2 - px1)
                ah = 8
                p = c.beginPath()
                p.moveTo(px2, py2)
                p.lineTo(px2 - ah * math.cos(ang - 0.45), py2 - ah * math.sin(ang - 0.45))
                p.lineTo(px2 - ah * math.cos(ang + 0.45), py2 - ah * math.sin(ang + 0.45))
                p.close()
                c.drawPath(p, fill=1, stroke=0)
            c.setFillColor(HexColor(SLATE_HEX))
            c.setFont("Helvetica", 12)
            c.drawString(0.65 * inch, 1.2 * inch, "Key boundary: multi-stage Dockerfile uses prod-deps (npm ci --omit=dev) — zero devDependencies in runtime image.")
        else:
            shot = Path(spec["shot"]) if spec.get("shot") else None
            has_img = shot is not None and shot.exists()
            max_text_w = (5.75 if has_img else 11.9) * inch
            c.setFillColor(HexColor(SLATE_HEX))
            y = page_h - 1.55 * inch
            font_size = 13.5 if has_img else 16
            for b in spec["bullets"]:
                wrapped = wrap_lines(c, f"•  {b}", max_text_w, "Helvetica", font_size)
                c.setFont("Helvetica", font_size)
                for wl in wrapped:
                    c.drawString(0.6 * inch, y, wl)
                    y -= (font_size + 6.5)
                y -= 9
            if has_img and shot is not None:
                c.drawImage(str(shot), 6.7 * inch, 1.05 * inch, width=6.0 * inch, height=5.0 * inch, preserveAspectRatio=True, anchor='n')

        c.setFillColor(HexColor(MUTED_HEX))
        c.setFont("Helvetica", 9.5)
        c.drawString(0.6 * inch, 0.38 * inch, f"MindMappa  |  Academic Intelligence (AIC-2027-P02) — Synthetic Demo Data  |  Slide {idx + 1} of {total}")
        c.showPage()

    c.save()
    print(f"Generated {out_path} ({total} slides)")


if __name__ == "__main__":
    base = Path("presentation/Academic_Intelligence_AIC-2027-P02")
    build_pptx(base.with_suffix(".pptx"))
    build_pdf(base.with_suffix(".pdf"))
