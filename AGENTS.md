<!-- BEGIN:nextjs-agent-rules -->
# This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` before writing any code. Heed deprecation notices.
<!-- END:nextjs-agent-rules -->

## BarberOS development workflow
- `BarberOS` is the production branch. `preview` is the development and testing branch.
- Use Neon `development` for preview work and Neon `production` only for live service.
- Make all code changes exclusively on `preview`.
- Never push, merge, or deploy to production without the user's explicit authorization.
- Before any database write, verify that the active local connection targets Neon `development`. If development credentials or the target cannot be verified, stop and ask the user.
- Never include credentials in this file.