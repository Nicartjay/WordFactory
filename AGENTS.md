# Project Instructions — Wordfactory

## Image & Video Generation Policy

- **Never use direct API calls for image or video generation.** Do not call Gemini or other generative media REST/SDK endpoints (such as `generativelanguage.googleapis.com`, `gemini-*-image*`, `gemini-nano-banana-*`, `gemini-omni-*`, or Veo), and do not run or create API-based image/video generator scripts (e.g., `scripts/generate-gemini-*.mjs` for images or videos) to generate visual assets.
- **Always use the `gflow-cli` MCP server** for all image and video generation in this project. On macOS, pass `browser_visibility="headed"` for `gflow-cli` video generations (e.g., `r2v`) to avoid headless Chrome closing the Flow tab right after submit.
- **Never fall back automatically on failure.** If `gflow-cli` MCP is unavailable, missing, or returns an error:
  1. Stop immediately and inform the user of the failure and error details.
  2. Do **not** fall back to the API or any other image/video generation tool on your own.
  3. Wait for the user to fix the MCP issue or explicitly instruct you how to proceed.
