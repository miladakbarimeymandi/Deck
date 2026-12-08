# Contributing to Deck

Thanks for stopping by! Deck is a small hobby project, and help of any size is welcome.

## Ways to help

- **Report a bug.** Open an issue and say what you did, what you expected, and what happened. Your browser version and the page you were on help a lot.
- **Suggest an idea.** Open an issue and describe the problem you want solved.
- **Send a pull request.** Small, focused changes are the easiest to review.

## Running it locally

1. Clone or download this repository.
2. Install Node.js and Apple's Command Line Tools (`xcode-select --install`).
3. Run the server directly with `node src/Resources/app/server.js` and open `http://localhost:7777`.
4. Edit `server.js` or `public/index.html`, restart the server and reload the page. The menu-bar helper is `src/Resources/native/Deck.swift`.

There is no build step and no dependencies: plain Node.js, one HTML file and one Swift file.

## Ground rules

- Keep it dependency-free and lightweight.
- No network requests, no tracking, no data collection. Ever.
- Match the code style of the file you are editing.
- Be kind. Everyone here is learning.
