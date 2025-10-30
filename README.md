# AI Image Edit Studio

A Next.js 15 application that uses ChatGPT to study a reference image, describe it bilingually, and craft an edit prompt for your base image.

## Setup

1. Add your OpenAI API key to `.env.local` (create the file if it doesn't already exist):
   ```bash
   OPENAI_API_KEY=sk-your-key-here
   ```
   Keys are available in the [OpenAI dashboard](https://platform.openai.com/api-keys).

2. Install dependencies and start the dev server:
   ```bash
   npm install
   npm run dev
   ```
   Visit [http://localhost:3000](http://localhost:3000) to try the chat.

## How It Works

1. **Analyze**  
   `app/api/image-edit/route.ts` sends the base + reference images (with your brief) to ChatGPT (`gpt-4.1-mini`) and returns bilingual guidance plus an English edit prompt.  
   `app/page.tsx` shows this in the right-hand pane with a global EN/TR toggle pinned to the viewport.

2. **Edit**  
   Adjust the English prompt (the exact text that fal.ai receives). The Turkish translation remains read-only for reference so you can keep the language switch consistent.

3. **Proceed**  
   When you click “Proceed to generation”, the same API route calls the selected fal.ai edit models with the English prompt and streams their image outputs back to the UI.

- `lib/models.ts` keeps the fal.ai model metadata (ids, labels, sample caps) shared by the picker and API.
- Tailwind CSS v4 powers the styling through `app/globals.css`.

Feel free to tweak the system prompt, add palette summaries, or integrate additional models. When deploying, remember to configure both `OPENAI_API_KEY` and `FAL_KEY`.

## Output

- Reference analysis (English / Turkish via toggle)
- Generated edit prompt (English / Turkish via toggle, but fal.ai always uses the English version)
- Per-model galleries honouring the sample counts you set, with inline error messages if a model fails
- A 0–10 rating slider beneath every generated image so you can keep quick notes on favourites

Copy prompts into other tools, download samples directly, or iterate with new references and model mixes.
