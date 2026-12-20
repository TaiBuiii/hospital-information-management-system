"""Turns the real test results into the LaTeX tables of Chapter 4 (Section 4.3).

Inputs  (results/):  pytest.xml (JUnit), e2e-chapter4-<browser>.json and e2e-flows-<browser>.json (Playwright)
Outputs (generated/): uicases.tex, backend_summary.tex, backend_all.tex, crossbrowser.tex, numbers.tex

Nothing here invents a result: "Status" is what the test runner reported and "Actual result" is the sentence the
test recorded after its own assertions passed (or the first line of the error when it failed).
Run:  python build.py
"""

import json
import re
import sys
import xml.etree.ElementTree as ET
from collections import OrderedDict
from pathlib import Path

HERE = Path(__file__).parent
RESULTS, OUT = HERE / "results", HERE / "generated"
BACKEND_TESTS = HERE.parent.parent / "backend" / "tests"
BROWSERS = [("chromium", "Chromium (Chrome, Edge)"), ("firefox", "Firefox"), ("webkit", "WebKit (Safari)")]

GROUPS = OrderedDict([
    ("AUTH", "Authentication (UC01)"),
    ("PAT", "Patient management (UC02--UC05)"),
    ("ENC", "Encounter registration (UC06--UC09)"),
    ("VIT", "Vital signs (UC10--UC13)"),
    ("HIS", "Medical history (UC19--UC23)"),
    ("EXAM", "Examination (UC14--UC15)"),
    ("DX", "Diagnosis (UC16--UC18)"),
    ("RX", "Prescription (UC24--UC29)"),
    ("ORD", "Paraclinical orders (UC30--UC34)"),
    ("LAB", "Laboratory results (UC42--UC46)"),
    ("IMG", "Imaging results (UC38--UC41)"),
    ("DISP", "Disposition (UC65--UC66)"),
    ("REC", "Medical record and patient statistics (UC59--UC63)"),
    ("ACC", "Account management (UC47--UC50)"),
    ("RPT", "Reports (UC54--UC58)"),
    ("AUD", "Audit trail"),
    ("RBAC", "Role-based access control"),
    ("I18N", "Multilingual interface"),
    ("RESP", "Responsive layout"),
])

TEX_MAP = {
    "\\": r"\textbackslash{}", "&": r"\&", "%": r"\%", "$": r"\$", "#": r"\#", "_": r"\_\allowbreak{}", "{": r"\{", "}": r"\}",
    "/": r"/\allowbreak{}",
    "~": r"\textasciitilde{}", "^": r"\textasciicircum{}", "–": "--", "—": "---", "→": r"$\rightarrow$",
    "⇄": r"$\leftrightarrow$", "≥": r"$\geq$", "≤": r"$\leq$", "×": r"$\times$", "…": r"\ldots{}", "°": r"\textdegree{}",
    "’": "'", "“": "``", "”": "''", "★": r"$\star$", "\u00a0": "~",
}


def tex(text: str) -> str:
    return "".join(TEX_MAP.get(c, c) for c in text)


def status_cell(ok: bool) -> str:
    return r"\textcolor{green!45!black}{\textbf{Passed}}" if ok else r"\textcolor{red!70!black}{\textbf{Failed}}"


# ---------------------------------------------------------------- Playwright
def walk(suite: dict):
    for spec in suite.get("specs", []):
        for test in spec.get("tests", []):
            yield spec, test
    for child in suite.get("suites", []):
        yield from walk(child)


def load_playwright(path: Path) -> list[dict]:
    if not path.exists():
        return []
    data = json.loads(path.read_text(encoding="utf-8"))
    rows = []
    for top in data.get("suites", []):
        for spec, test in walk(top):
            notes: dict[str, list[str]] = {}
            for a in test.get("annotations", []):
                notes.setdefault(a["type"], []).append(a.get("description", ""))
            results = test.get("results", [])
            error = ""
            if results and results[-1].get("error"):
                error = re.sub(r"\x1b\[[0-9;]*m", "", results[-1]["error"].get("message", "")).strip().splitlines()[0]
            rows.append({"title": spec["title"], "ok": test.get("status") in ("expected", "flaky"),
                         "skipped": test.get("status") == "skipped", "notes": notes, "error": error,
                         "ms": sum(r.get("duration", 0) for r in results)})
    return rows


# ---------------------------------------------------------------- UI test cases
def ui_cases(rows: list[dict]) -> tuple[str, int, int]:
    groups: dict[str, list[dict]] = {k: [] for k in GROUPS}
    for r in rows:
        n = r["notes"]
        if "id" not in n:
            continue
        groups.setdefault(n["id"][0].split("-")[1], []).append(r)
    for cases in groups.values():
        cases.sort(key=lambda c: c["notes"]["id"][0])
    out, total, passed = [], 0, 0
    for key, title in GROUPS.items():
        cases = groups.get(key, [])
        if not cases:
            continue
        out.append(rf"\subsubsection{{{title}}}")
        out.append(r"\begingroup\footnotesize\setlength{\tabcolsep}{3pt}\renewcommand{\arraystretch}{1.15}")
        out.append(r"\begin{longtable}{@{}>{\raggedright\arraybackslash}p{0.115\textwidth}"
                   r">{\raggedright\arraybackslash}p{0.27\textwidth}>{\raggedright\arraybackslash}p{0.21\textwidth}"
                   r">{\raggedright\arraybackslash}p{0.25\textwidth}>{\raggedright\arraybackslash}p{0.08\textwidth}@{}}")
        out.append(rf"\caption{{Test cases: {title}}}\label{{tab:cases-{key.lower()}}}\\")
        head = r"\toprule \textbf{ID / use case} & \textbf{Test case and input} & \textbf{Expected result} & \textbf{Actual result} & \textbf{Status} \\ \midrule"
        out += [head, r"\endfirsthead", head, r"\endhead", r"\bottomrule \endfoot"]
        for c in cases:
            n = c["notes"]
            actual = " ".join(n.get("actual", [])) if c["ok"] else f"FAILED: {c['error']}"
            total += 1
            passed += c["ok"]
            out.append(
                rf"\textbf{{{tex(n['id'][0])}}}\newline {tex(n['uc'][0])} & "
                rf"\textbf{{{tex(n['title'][0])}}}\newline \emph{{Input:}} {tex(n['input'][0])} & "
                rf"{tex(n['expected'][0])} & {tex(actual)} & {status_cell(c['ok'])} \\ \midrule"
            )
        out.append(r"\end{longtable}\endgroup")
    return "\n".join(out) + "\n", total, passed


# ---------------------------------------------------------------- pytest
def module_doc(module: str) -> str:
    path = BACKEND_TESTS / f"{module}.py"
    if not path.exists():
        return ""
    m = re.match(r'\s*"""(.*?)"""', path.read_text(encoding="utf-8"), re.S)
    return " ".join(m.group(1).split()) if m else ""


def backend_tables() -> tuple[str, str, dict]:
    path = RESULTS / "pytest.xml"
    if not path.exists():
        return "", "", {"tests": 0, "passed": 0, "modules": 0}
    root = ET.parse(path).getroot()
    modules: OrderedDict[str, list[tuple[str, bool]]] = OrderedDict()
    for case in root.iter("testcase"):
        module = case.get("classname", "").split(".")[-1]
        ok = not any(child.tag in ("failure", "error", "skipped") for child in case)
        modules.setdefault(module, []).append((case.get("name", ""), ok))
    summary = [r"\begin{table}[H]\centering\small", r"\caption{Automated backend tests (pytest) per module}\label{tab:backend-summary}",
               r"\begin{tabular}{@{}>{\raggedright\arraybackslash}p{0.30\textwidth}>{\raggedright\arraybackslash}p{0.44\textwidth}rr@{}}", r"\toprule",
               r"\textbf{Module} & \textbf{What it verifies} & \textbf{Tests} & \textbf{Passed} \\ \midrule"]
    all_rows = [r"\begingroup\footnotesize", r"\begin{longtable}{@{}p{0.30\textwidth}p{0.50\textwidth}p{0.08\textwidth}@{}}",
                r"\caption{All automated backend tests and their results}\label{tab:backend-all}\\",
                r"\toprule \textbf{Module} & \textbf{Test} & \textbf{Status} \\ \midrule \endfirsthead",
                r"\toprule \textbf{Module} & \textbf{Test} & \textbf{Status} \\ \midrule \endhead", r"\bottomrule \endfoot"]
    total = passed = 0
    for module, tests in modules.items():
        ok = sum(1 for _, o in tests if o)
        total, passed = total + len(tests), passed + ok
        summary.append(rf"\texttt{{{tex(module)}}} & {tex(module_doc(module))} & {len(tests)} & {ok} \\")
        for name, o in tests:
            all_rows.append(rf"\texttt{{{tex(module)}}} & \texttt{{{tex(name)}}} & {status_cell(o)} \\")
    summary += [r"\midrule", rf"\textbf{{Total}} & & \textbf{{{total}}} & \textbf{{{passed}}} \\", r"\bottomrule", r"\end{tabular}", r"\end{table}"]
    all_rows += [r"\end{longtable}\endgroup"]
    return "\n".join(summary) + "\n", "\n".join(all_rows) + "\n", {"tests": total, "passed": passed, "modules": len(modules)}


# ---------------------------------------------------------------- browsers
def crossbrowser() -> tuple[str, dict]:
    flows = [r for r in load_playwright(RESULTS / "e2e-flows-chromium.json") if not r["skipped"]]
    suites = [("flows", f"End-to-end flows (Vietnamese UI, {len(flows)} scenarios)"), ("chapter4", "Documented test cases (English UI)")]
    lines = [r"\begin{table}[H]\centering\small", r"\caption{Browser compatibility: end-to-end tests passed per browser engine}\label{tab:browsers}",
             r"\begin{tabular}{@{}>{\raggedright\arraybackslash}p{0.34\textwidth}*{3}{>{\centering\arraybackslash}p{0.17\textwidth}}@{}}", r"\toprule", r"\textbf{Suite} & " + " & ".join(rf"\textbf{{{b[1]}}}" for b in BROWSERS) + r" \\ \midrule"]
    facts: dict[str, str] = {}
    for key, title in suites:
        cells = []
        for browser, _ in BROWSERS:
            rows = load_playwright(RESULTS / f"e2e-{key}-{browser}.json")
            rows = [r for r in rows if not r["skipped"]]
            ok = sum(r["ok"] for r in rows)
            cells.append(f"{ok} / {len(rows)}" if rows else "not run")
            facts[f"{key}-{browser}"] = f"{ok}/{len(rows)}" if rows else "n/a"
        lines.append(rf"{tex(title)} & " + " & ".join(cells) + r" \\")
    lines += [r"\bottomrule", r"\end{tabular}", r"\end{table}"]
    return "\n".join(lines) + "\n", facts


def main() -> int:
    OUT.mkdir(exist_ok=True)
    chapter4 = load_playwright(RESULTS / "e2e-chapter4-chromium.json")
    cases, n_cases, n_ok = ui_cases(chapter4)
    summary, everything, backend = backend_tables()
    browsers, facts = crossbrowser()
    flows = [r for r in load_playwright(RESULTS / "e2e-flows-chromium.json") if not r["skipped"]]
    (OUT / "uicases.tex").write_text(cases, encoding="utf-8")
    (OUT / "backend_summary.tex").write_text(summary, encoding="utf-8")
    (OUT / "backend_all.tex").write_text(everything, encoding="utf-8")
    (OUT / "crossbrowser.tex").write_text(browsers, encoding="utf-8")
    numbers = {
        "NumUiCases": n_cases, "NumUiCasesPassed": n_ok, "NumBackendTests": backend["tests"],
        "NumBackendPassed": backend["passed"], "NumBackendModules": backend["modules"],
        "NumFlowTests": len(flows), "NumFlowPassed": sum(r["ok"] for r in flows),
    }
    (OUT / "numbers.tex").write_text("".join(f"\\newcommand{{\\{k}}}{{{v}}}\n" for k, v in numbers.items()), encoding="utf-8")
    print(numbers, facts)
    return 0


if __name__ == "__main__":
    sys.exit(main())
