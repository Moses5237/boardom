# Design

Boardom should feel familiar to anyone who has used Trello, Todoist, Asana or Linear: the same places for the
same things, with our own name, logo and colours. Every new screen follows this; a change to it is a decision,
made here first.

## What the leading apps share, and we do too

The owner chose six pictures of such apps as the direction (2026-12-28).

| Pattern                                         | In Boardom                                                                                                                                                                  |
| ----------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A side panel, always there                      | Logo, all boards, each board with its colour, the account at the foot                                                                                                       |
| A white page, quiet lists, cards that stand out | Light grey lists; white cards with a thin edge and a soft shadow that lifts under the pointer                                                                               |
| The way here above the title                    | Boards / this board                                                                                                                                                         |
| A list's head says what is in it                | A colour mark, the name, how many cards, and its ⋯ menu                                                                                                                     |
| A card is read at a glance                      | Status first, then the title, then small outlined facts: labels with a coloured dot, date, checklist                                                                        |
| ⋯ on every card                                 | Open, move to another list, delete. With more than five other lists, “Move to…” opens the card at its Move part                                                             |
| The whole card opens it                         | Only the status and the menu lie above that                                                                                                                                 |
| Adding never leaves the page                    | “+ Add card” at the foot of each list; Enter adds, and the next can be typed                                                                                                |
| A card opens in a wide window                   | What it says on the left, its properties on the right                                                                                                                       |
| How far along is it                             | A bar with how many cards are done                                                                                                                                          |
| Finding a card                                  | One line above the lists: a search in the titles, and status, label and person. On a phone the last three are behind “Filter”                                               |
| Phones get their own layout                     | A navy bar on top; one list fills most of the screen and snaps into place; windows rise from the bottom                                                                     |
| People have faces                               | Their picture, or coloured initials without one, with a mark for their status that differs in shape as well as colour. The word is under their name where people are listed |
| Undo, not “are you sure”                        | For moves and status. Only deleting asks                                                                                                                                    |

Nothing is shown before it works: no tabs until there is a calendar.

## Rules

- **One main button** on a screen, filled. Others are plain or tinted. Red is only for deleting.
- **Colour:** blue for what can be done, navy for bars, neutral for the rest. Boards, lists and labels carry small
  marks of colour, never whole backgrounds. Status has its own three: grey, amber, green, always with an icon and
  the word.
- **Type:** Figtree, served by us. Page title 1.625rem/700, section 1rem/650, text 1rem, small facts 0.8125rem. Nothing smaller.
- **Space** in steps of 4 px: 4, 8, 12, 16, 24, 32, 48. Corners: 8 for controls, 10 for cards, 14 for lists, 16 for windows.
- **Depth:** a shadow only for what can be moved or floats: cards, tiles, windows, the undo bar.
- **Icons** are drawn lines from `icons.tsx`, never emoji, and never alone without a name for screen readers.
- **Motion** under 200 ms, only to show what changed; none when the system asks for less.
- **Empty screens** say so in three words, with the way to add right there.
- **Light and dark** are both designed. Text is at least 4.5:1, edges of fields 3:1 (a button is known by its words), targets 44 px.
- **Before a screen is done:** look at it at 1440, 768 and 390 px, light and dark, with real content: long titles, an
  empty list, a full list. And at 640 × 360, a phone on its side, where the page scrolls instead of the lists.

## Where the next features go

- **Assigned people and comments (7):** round pictures of the members beside the board's title; the picture and a comment count in a card's facts.
- **Bell (8), calendar (12):** the bell at the foot of the side panel; Board and Calendar as tabs under the title.
- **Not in the plan, seen in the owner's pictures:** a card's history with “restore this version”, an activity page,
  a board overview. The owner decides whether they join it.

## Words

- Plain, short English. A button, menu item or field label is one to three words, never a sentence: “Add card”,
  “Move”, “Delete”.
- A message says what happened in one short line. A question before deleting names what goes.
- No chatty, clever or selling words, no tips, no explaining what the screen already shows.
- Written for someone who is not technical: common words, no “please”, “successfully” or “something went wrong”.
  An error says what to do: “Couldn’t add that. Try again.”
- One sentence has no full stop. Only a question before deleting, removing or leaving is a question, and the
  button that answers it is the verb: “Delete”, not “OK”. The server's messages follow the same rules.

## Usability

Each new screen is checked against these before it goes live:

- What people do most is at the top and takes the fewest steps. A menu has about seven items at most.
- A change shows that it was saved, and a failure shows beside the control that caused it.
- What can be undone has Undo; what can't is asked first. Text someone typed is never dropped without a word.
- A control someone may not use is not shown.
- Everything works by keyboard, the focus never gets lost, and state is never shown by colour alone.
- On touch screens, targets are 44px and text in fields at least 16px, so that a phone does not zoom in.
