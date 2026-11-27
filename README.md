# MCT, medical coding tool

Scan a medical report and get a first-pass coding sheet for a coder to review:
ICD-10-CM diagnoses in billing order, CPT / HCPCS / ICD-10-PCS service lines with
modifiers, units and diagnosis pointers, the E/M level with its MDM breakdown,
provider queries, and checks to make before the claim is released.

The report is read and coded by Claude through the Anthropic API. Every code comes
with the exact words from the report that support it, and those words are highlighted
in the report so the coder can check each one.

## Run it

Windows: double-click `start.bat`. The first run sets up a virtual environment and
installs the one dependency, then the app opens in the browser.

Any OS:

```
python -m venv .venv
.venv/bin/pip install -r requirements.txt      # Windows: .venv\Scripts\pip
.venv/bin/python server.py --open              # Windows: .venv\Scripts\python
```

Needs Python 3.10 or newer and an Anthropic API key. The app asks for the key the
first time you scan and saves it in `.env` in this folder (never committed).
Without a key, "Try the sample report" plays a prepared demo result.

## Use it

1. Drop a report (PDF, scanned image, Word or text file) or paste the text.
2. Pick what to code for, or leave it on Auto.
3. Select "Scan and code".
4. Review the sheet. Select a row to see why the code was chosen and where it comes
   from in the report. Remove any line you reject, then copy, export CSV or print.

## Files

```
server.py          local web server and API (127.0.0.1 only)
coder.py           coding prompt, result schema, Claude call, code format checks
web/index.html     page
web/styles.css     layout, form styling, animation, print styles
web/app.js         intake, live scan progress, coding sheet, export
web/sample.js      fictional sample report and its demo result
start.bat          one-click start on Windows
requirements.txt   Python dependency (anthropic)
app/               optional no-install static desk (see below)
```

### Static desk (`app/`)

A browser-only companion that needs no Python or API key. Open `app/index.html`
through any static web server, for example:

```
python -m http.server 8770
# then open http://127.0.0.1:8770/app/index.html
```

It uses the bundled rule-based engine in `app/lib/engine.js` and a local subset of
ICD-10-CM / CPT data in `app/lib/data.js`. It can paste text, run OCR/PDF in the
browser, propose codes and modifiers, and export the result, but it does not call
Claude. Use the main `web/` app above for full AI-assisted coding.

Settings, optional, in `.env`: `MCT_MODEL` (default `claude-opus-5-5`),
`MCT_EFFORT` (default `high`), `MCT_PORT` (default: first free port from 8765).

## Before you rely on it

- The codes are AI suggestions. A certified coder must check each one against the
  current code books, NCCI edits and payer rules before billing.
- Reports are sent to Anthropic's API. Use de-identified reports unless your
  organization has an agreement that covers patient data.
- Code formats are checked, but codes are not looked up against the official
  yearly code files.
- CPT is a registered trademark of the American Medical Association, and using CPT
  codes commercially needs an AMA licence. Descriptions shown by the tool are
  plain-language paraphrases, not official descriptors.
