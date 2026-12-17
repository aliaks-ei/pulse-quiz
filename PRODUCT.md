# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users

Older adults (65+) on both sides of the game:

- Hosts create quizzes and run a game for family, friends, a club or a care home.
- Players join the game and answer questions.

Both may have weaker eyesight, less precise touch, and little experience with apps. Many have never used a "room code" or a "magic link" before.

## Product Purpose

Pulse Quiz lets one person show a quiz on a shared screen (TV or laptop) while everyone in the room answers on their own phone. Success: a first-time older host can sign in, write a short quiz, and start a game without help; a first-time older player can join and answer without help.

## Operating Context

- The question shows on a shared TV or laptop. Each player answers on a phone.
- The host usually sits near the shared screen and runs the game from it.
- Players join with a room code read off the shared screen, a QR code, or an invite link.
- Players do not create accounts. Hosts sign in with an email link or Google.
- Resume works only in the same browser on the same device.

## Capabilities and Constraints

- Quizzes have sections, four-choice questions with one right answer, timers, points, media, and translations (en, pl, ru, be).
- Room codes are 8 characters from `ABCDEFGHJKLMNPQRSTUVWXYZ23456789` (no I, O, 0, 1).
- Game integrity (answers, scoring, advancing) is enforced by the Cloudflare Worker and the live session Durable Object.
- The UI still shows the old name "Homebase Trivia"; the product is now called Pulse Quiz.

## Product Principles

1. One clear next step per screen. Advanced options stay hidden until asked for.
2. Say what will happen in plain words before it happens.
3. Big text, big targets, high contrast, no time pressure the user did not choose.
4. Never rely on color alone: answers carry a letter and a shape too.

## Accessibility & Inclusion

Target WCAG 2.2 AA as a floor, with larger-than-minimum text (18px+ body) and touch targets (48px+) for older users.
