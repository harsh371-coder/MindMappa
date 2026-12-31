"""Reproducible 8-slide PPTX + PDF presentation generator for Academic Intelligence (AIC-2027-P02).

Run: python presentation/generate_slides.py
Requires: pip install python-pptx reportlab pillow
Embeds real application screenshots automatically when present in presentation/screenshots/.
"""
from pathlib import Path
import sys

try:
    from pptx import Presentation
    from pptx.dml.color import RGBColor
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
SLATE_HEX = "#334155"
MUTED_HEX = "#64748B"
BG_HEX = "#F6F8FA"

NAVY = RGBColor(0x0F, 0x24, 0x3E)
SLATE = RGBColor(0x33, 0x41, 0x55)
MUTED = RGBColor(0x64, 0x74, 0x8B)
BG = RGBColor(0xF6, 0xF8, 0xFA)

SLIDES = [
    (
        "1. Identical Marks Hide Different Needs",
        [
            "Product: Academic Intelligence (AIC-2027-P02) — AI Mill Learning Intelligence.",
            "Teachers answer three questions fast: Which idea? What evidence? Did it help?",
            "4/8 hides whether a learner thinks current is used up vs struggles with V = I × R.",
            "Non-negotiables: teacher final say, reviewed content only, units & bounds, privacy."
        ],
        None,
        "Open with the teacher's dilemma in a 38-learner classroom. Clarify scope boundaries."
    ),
    (
        "2. The 38-Learner Case Study (Synthetic Fixture)",
        [
            "Fictional Saraswati Vidya Niketan, Nashik — Class 10-B (38 learners, Electricity).",
            "Aarav (4/8): MIS-01 — current used up (Q3=B, Q6=C). Diya (4/8): GAP-04 (Q7, Q8).",
            "Imran (8/8): extension ready. Meher: absent due to illness → oral check override.",
            "Distribution: 9 MIS-01, 6 MIS-02, 7 GAP-04, 16 no issue (synthetic demo data)."
        ],
        "presentation/screenshots/01-login.png",
        "State explicitly that all learners, marks, and approvals are fictional demo fixtures."
    ),
    (
        "3. End-to-End Evidence Workflow",
        [
            "Diagnostic (15 min) → objective code marking → misconception detection (>=2, >=60%).",
            "Teacher confirms → assigns real activity via idempotent resolver (/assignments/:id/open).",
            "Learners run Ohm's law lab (A1/A2, 0–6 V) & 3-item MentorMind practice sets.",
            "Re-test (18 Dec): 7 of 9 resolve MIS-01; 2 unresolved get teacher check-in.",
            "Teacher dashboard tracks per-learner completion live (X/Y done · Z active)."
        ],
        "presentation/screenshots/07-learn-map.png",
        "Highlight server-side assignment resolution and individual completion tracking."
    ),
    (
        "4. System Architecture & Tenant Boundaries",
        [
            "TypeScript modular monolith: React/Vite SPA + Fastify API + PostgreSQL 16 + Worker.",
            "Shared @ai/domain engine runs identical BKT, Ohm's law, unit, and rubric math.",
            "PostgreSQL FORCE RLS with non-owner ai_app role; dedicated one-time seed service.",
            "Append-only audit_event table; isolated second tenant Deccan Pune verified."
        ],
        "presentation/screenshots/12-admin.png",
        "Explain least-privilege separation between migrate, seed, app, and worker containers."
    ),
    (
        "5. Deterministic BKT vs Guarded AI Drafting",
        [
            "BKT (AC-M5): prior 0.30, learn 0.15, guess 0.20, slip 0.10.",
            "C, W, C, C sequence: 0.30 -> 0.710 -> 0.349 -> 0.751 -> 0.942 (mastered, >=2 kinds).",
            "AI Gateway: prompts/*.md, source gate (ELE-01+06 blocked), roster PII scrub, INR cap.",
            "Status honesty: mock modes default; LIVE AI UNVERIFIED (no LLM_API_KEY configured)."
        ],
        "presentation/screenshots/03-planner.png",
        "Be completely transparent that live AI requires owner-provided LLM_API_KEY."
    ),
    (
        "6. Live Screens: Class View, LabVerse & Report",
        [
            "Class Workspace: ideas ranked first, resilient grid, live assignment tracker.",
            "LabVerse: prediction lock, 0–6 V bounds, A1/A2 equal, 9.94 Ω fixture slope.",
            "Historical Report: as-of IST dates for ideas AND mastery summary + CSV parity.",
            "Checked across 390 px, 768 px, and 1440 px viewports with Playwright."
        ],
        "presentation/screenshots/02-class-workspace.png",
        "Walk through real screenshots captured from the live running application."
    ),
    (
        "7. Measured Verification & Load Results (2026-12-27)",
        [
            "Build & Migrations: 5 workspaces built; 001→004 clean + additive on active DB.",
            "Unit: 17/17 PASS (0 skipped). Strict Integration: 12/12 PASS (0 skipped).",
            "Official T-24: 400 independent learners, 1 common exam, 400/400 receipts,",
            "  0 failures, 0 duplicates, 1.80 s total, p95 = 170.1 ms (<500 ms target).",
            "Clean Install: isolated localai_cleancheck + seed + restart persistence PASS."
        ],
        "presentation/screenshots/06-report.png",
        "Present strictly measured numbers from actual Docker test executions."
    ),
    (
        "8. Honest Limitations, Audit & Readiness",
        [
            "npm audit --omit=dev: 0 critical, 3 high (@fastify/static, react-router, zod).",
            "Full audit: 3 critical in dev-only tinypool/vitest (deferred major bumps).",
            "Live AI (AI_MODE=live): UNVERIFIED (awaiting private LLM_API_KEY in .env).",
            "ClamAV strict scanner optional profile; local demo uses SCANNER_MODE=mock.",
            "No pilot/prod deployment without DPDP/legal review and owner approval."
        ],
        "presentation/screenshots/11-trainer-skillproof.png",
        "Close with honest readiness status and exact next steps before external pilot."
    )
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


def build_pptx(out_path: Path):
    prs = Presentation()
    prs.slide_width = Inches(13.333)
    prs.slide_height = Inches(7.5)
    blank = prs.slide_layouts[6]

    for idx, (title, bullets, shot_rel, notes) in enumerate(SLIDES):
        slide = prs.slides.add_slide(blank)
        fill = slide.background.fill
        fill.solid()
        fill.fore_color.rgb = BG

        bar = slide.shapes.add_shape(1, Inches(0), Inches(0), Inches(13.333), Inches(1.05))
        bar.fill.solid()
        bar.fill.fore_color.rgb = NAVY
        bar.line.fill.background()

        tb = slide.shapes.add_textbox(Inches(0.65), Inches(0.25), Inches(12.0), Inches(0.6))
        p = tb.text_frame.paragraphs[0]
        p.text = title
        p.font.size = Pt(26)
        p.font.bold = True
        p.font.color.rgb = RGBColor(0xFF, 0xFF, 0xFF)

        shot = Path(shot_rel) if shot_rel else None
        has_img = shot is not None and shot.exists()
        body_w = Inches(5.7 if has_img else 11.9)
        btb = slide.shapes.add_textbox(Inches(0.65), Inches(1.45), body_w, Inches(5.1))
        btf = btb.text_frame
        btf.word_wrap = True
        for bi, line in enumerate(bullets):
            bp = btf.paragraphs[0] if bi == 0 else btf.add_paragraph()
            bp.text = f"•  {line}"
            bp.font.size = Pt(17 if has_img else 19)
            bp.font.color.rgb = SLATE
            bp.space_after = Pt(14)

        if has_img and shot is not None:
            slide.shapes.add_picture(str(shot), Inches(6.6), Inches(1.45), width=Inches(6.1))

        ftb = slide.shapes.add_textbox(Inches(0.65), Inches(6.92), Inches(12.0), Inches(0.4))
        fp = ftb.text_frame.paragraphs[0]
        fp.text = f"AI Mill | Academic Intelligence (AIC-2027-P02) — Synthetic Demo Data  |  Slide {idx + 1} of 8"
        fp.font.size = Pt(11)
        fp.font.color.rgb = MUTED

        slide.notes_slide.notes_text_frame.text = notes

    out_path.parent.mkdir(parents=True, exist_ok=True)
    prs.save(str(out_path))
    print(f"Generated {out_path}")


def build_pdf(out_path: Path):
    if not HAS_REPORTLAB:
        print("reportlab not installed; skipping PDF export.")
        return
    page_w, page_h = landscape((13.333 * inch, 7.5 * inch))
    c = pdf_canvas.Canvas(str(out_path), pagesize=(page_w, page_h))
    for idx, (title, bullets, shot_rel, _notes) in enumerate(SLIDES):
        c.setFillColor(HexColor(BG_HEX))
        c.rect(0, 0, page_w, page_h, fill=1, stroke=0)

        c.setFillColor(HexColor(NAVY_HEX))
        c.rect(0, page_h - 1.05 * inch, page_w, 1.05 * inch, fill=1, stroke=0)

        c.setFillColor(HexColor("#FFFFFF"))
        c.setFont("Helvetica-Bold", 24)
        c.drawString(0.65 * inch, page_h - 0.68 * inch, title)

        shot = Path(shot_rel) if shot_rel else None
        has_img = shot is not None and shot.exists()
        max_text_w = (5.6 if has_img else 11.8) * inch

        c.setFillColor(HexColor(SLATE_HEX))
        y = page_h - 1.65 * inch
        font_size = 15 if has_img else 17
        for b in bullets:
            wrapped = wrap_lines(c, f"•  {b}", max_text_w, "Helvetica", font_size)
            c.setFont("Helvetica", font_size)
            for wl in wrapped:
                c.drawString(0.65 * inch, y, wl)
                y -= (font_size + 7)
            y -= 10

        if has_img and shot is not None:
            try:
                c.drawImage(str(shot), 6.55 * inch, 1.0 * inch, width=6.1 * inch, height=5.0 * inch, preserveAspectRatio=True, anchor='n')
            except Exception as err:
                print(f"Warning: could not embed {shot} in PDF: {err}")

        c.setFillColor(HexColor(MUTED_HEX))
        c.setFont("Helvetica", 10)
        c.drawString(0.65 * inch, 0.4 * inch, f"AI Mill | Academic Intelligence (AIC-2027-P02) — Synthetic Demo Data  |  Slide {idx + 1} of 8")
        c.showPage()

    c.save()
    print(f"Generated {out_path}")


if __name__ == "__main__":
    base = Path("presentation/Academic_Intelligence_AIC-2027-P02")
    build_pptx(base.with_suffix(".pptx"))
    build_pdf(base.with_suffix(".pdf"))
