# Security Summary

**Reviewed Files**: 46
**Issues Resolved**: 4

### Issues Resolved
| Area | File | Line | What Was Happening | Impact | Status | How It Was Fixed |
|---|---|---|---|---|---|---|
| Unauthenticated Email Relay | `chat-ocong/frontend/netlify/functions/send-otp.js` & `chat-ocong/backend/worker.js` | 129 (`send-otp.js`), 1145 (`worker.js`) | The Netlify OTP mail endpoint accepted unauthenticated POST requests from any caller to send email via Gmail SMTP, while the Worker sent unsigned payloads. | High | Fixed | Enforced fail-closed server-to-server authentication (`503` when unconfigured, `403` on missing/invalid/expired auth) using shared key and HMAC-SHA256 timestamped body signatures verified with timing-safe comparison, and updated the Worker sender to sign outgoing OTP requests. |
| Vulnerable Third-Party Dependency (DOMPurify) | `package.json`, `bun.lock`, `chat-ocong/frontend/assets/vendor/purify.min.js` | 1 (`purify.min.js`) | Bundled `dompurify@3.4.18` was affected by a high-severity HTML sanitization bypass advisory affecting versions below `3.5.0`. | High | Fixed | Upgraded `dompurify` to `3.5.11` and updated the vendored browser asset `chat-ocong/frontend/assets/vendor/purify.min.js` to match. |
| Unescaped Dynamic Regular Expression Input | `chat-ocong/backend/source-verification.js` | 307 | Custom `unitFilter` strings were interpolated directly into `new RegExp(...)` without escaping regex metacharacters, alongside a broken word boundary check after `%`. | Medium | Fixed | Escaped regex metacharacters in `unitFilter`, conditionally applied trailing word boundaries only for word characters, and separated `%` cleanly from alphabetic units. |
| Missing Auth Header Propagation on Refresh | `chat-ocong/backend/worker.js` | 9659–10152 | Multiple authenticated conversation, message, settings, memory, schedule, and upload routes omitted `authHeaders` from `jsonResponse()`, dropping `X-Refreshed-Token` headers. | Low | Fixed | Passed `authHeaders` consistently across authenticated route responses so refreshed session tokens are always delivered cleanly. |

### Safeguards Verified
| Area | File | How It's Protected |
|---|---|---|
| API Keys & Secrets | `chat-ocong/backend/worker.js`, `chat-ocong/backend/byok-crypto.js`, `server.ts` | Provider secrets and BYOK encryption keys stay strictly server-side; stored BYOK API keys are encrypted with AES-GCM and masked in responses, and error messages pass through secret redaction helpers. |
| Database Queries | `chat-ocong/backend/worker.js`, `server.ts` | All SQL/D1 queries across auth, conversations, workspace projects, RAG, and billing bind parameters with prepared statements rather than string concatenation. |
| Access Control & Session Auth | `chat-ocong/backend/worker.js`, `server.ts` | Protected routes require verified Bearer JWTs (`401` when missing/invalid) and scope queries with `user_id` ownership checks; PHP runner and OTP relay functions enforce timing-safe server-to-server HMAC checks. |
| Untrusted HTML Preview & Chat Rendering | `chat-ocong/backend/workspace-shared.js`, `chat-ocong/frontend/script.js` | Live workspace previews run inside isolated preview frames with generated nonces and Content-Security-Policy headers, while chat HTML rendering sanitizes markdown output via DOMPurify `3.5.11`. |

## PoC Verification

### Unauthenticated Email OTP Relay in Netlify Function

#### Summary
| Field | Value |
|---|---|
| Issue Type | Missing Server-to-Server Authentication on Email Relay |
| Impact | High |
| Affected File | `chat-ocong/frontend/netlify/functions/send-otp.js:129` |
| Test Scenario | Direct `POST /.netlify/functions/send-otp` with `{"to":"user@example.com","otp":"123456"}` and no authentication headers, a wrong `x-otp-service-key`, or an expired `x-otp-service-ts` HMAC signature. |

#### How It Was Fixed
Added `verifyServerToServerAuth` in `send-otp.js` (checking `OTP_SERVICE_SECRET` or fallback `JWT_SECRET` using timing-safe comparison and a 180-second HMAC-SHA256 signature window) and added `buildOtpServiceAuthHeaders` in `worker.js` to sign every backend OTP request.

#### Step-by-Step Trace
| Step | What Happens in the Code | Outcome |
|---|---|---|
| 1 | Unauthenticated POST JSON payload arrives at `exports.handler` (`send-otp.js:187`) | Enters method check (`POST`) and reaches server auth verification |
| 2 | `verifyServerToServerAuth(event.headers, rawBody)` (`send-otp.js:196`) checks configured secrets, `x-otp-service-key`, and `x-otp-service-ts`/`x-otp-service-sig` | Rejects missing/invalid key or stale timestamp (`503` if no server secret configured, `403` on missing/invalid/expired auth) |
| 3 | Request never reaches `JSON.parse` or `sendOtpEmail` | **Handled Safely** |

#### Conclusion
**Fix Verified** - Only requests carrying a valid server secret key or fresh HMAC-SHA256 signature from the backend can invoke the Gmail OTP mail sender.

---

### DOMPurify Vulnerable Sanitizer Version

#### Summary
| Field | Value |
|---|---|
| Issue Type | Vulnerable Client-Side HTML Sanitization Library (`<3.5.0`) |
| Impact | High |
| Affected File | `chat-ocong/frontend/assets/vendor/purify.min.js:1` |
| Test Scenario | Inspecting installed `dompurify` package and vendored browser bundle against known `<3.5.0` sanitization bypass advisory, verified via `bun audit --json` and `scripts/test-security-and-bugfixes.mjs`. |

#### How It Was Fixed
Upgraded `dompurify` in `package.json`/`bun.lock` to `3.5.11` and replaced the vendored `chat-ocong/frontend/assets/vendor/purify.min.js` asset with the `3.5.11` distribution build.

#### Step-by-Step Trace
| Step | What Happens in the Code | Outcome |
|---|---|---|
| 1 | Frontend loads `assets/vendor/purify.min.js` in `chat-ocong/frontend/index.html` | Initializes `DOMPurify` (`version === "3.5.11"`) |
| 2 | Dependency audit (`bun audit --json`) and test assertion (`scripts/test-security-and-bugfixes.mjs`) inspect both `bun.lock` and the vendored header | Zero `dompurify` advisories reported; version `>= 3.5.0` verified |
| 3 | Untrusted markdown HTML passes through `DOMPurify.sanitize` in `script.js` | **Handled Safely** |

#### Conclusion
**Fix Verified** - Both the Node dependency graph and the browser-vendored sanitizer bundle now run patched DOMPurify `3.5.11`.

---

### Unescaped Dynamic Regular Expression in Source Verification

#### Summary
| Field | Value |
|---|---|
| Issue Type | Unescaped Regular Expression Interpolation |
| Impact | Medium |
| Affected File | `chat-ocong/backend/source-verification.js:303` |
| Test Scenario | Calling `computeGroundedNumericStats([{ domain: 'c.test', mainText: 'Harga minimum adalah 10$ dan biaya admin 20$.' }], '$')` or omitting `unitFilter` on `'50% '` percentages. |

#### How It Was Fixed
Escaped all regex metacharacters in `unitFilter` before building the `RegExp`, appended `\b` only when the unit ends with a word character, and moved `%` outside `\b` in the default regex.

#### Step-by-Step Trace
| Step | What Happens in the Code | Outcome |
|---|---|---|
| 1 | Caller supplies `$` (or regex metacharacters) as `unitFilter` to `computeGroundedNumericStats` (`source-verification.js:302`) | Escaped to `\$` at line `303` before `new RegExp(...)` |
| 2 | Trailing boundary check skips `\b` because `$` is non-word, matching `10$` and `20$` cleanly | Extracts `{ unit: '$', sampleCount: 2, mean: 15 }` without error |
| 3 | Default regex separates `%` from `\b` so `50% ` matches cleanly (`scripts/test-security-and-bugfixes.mjs`) | **Handled Safely** |

#### Conclusion
**Fix Verified** - Metacharacter `unitFilter` values cannot corrupt the regex pattern and percentage figures extract reliably.
