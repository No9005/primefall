# Online match markers (issue 545)

What the planning and end screens add in an online match (ADR 0028). Agreed with the owner on a design board in a chat session, then built in `apps/web` (`online-markers.ts`, `OnlineHud.tsx`, `PlanningScreen.tsx`, `EndScreen.tsx`). The pictures are screenshots of the build at 844 x 390; the screenshot tool stages every state: `npm run screenshots -w apps/web -- --scenario online-markers` and `--scenario end-online` (the states are fixed by `?online=<state>`, see `onlinePreviewOf`).

No marker may tell anything about a hidden plan: only counts of commitment and the state of a Seat.

| File | What |
|---|---|
| `waiting.png` | After the Commit: the button reads WAITING FOR PLAYERS / 2 / 4 committed |
| `reconnecting.png` | The connection bar, the pills moved below it |
| `seat-marker.png` | The Hero panel with the seat marker row (a disconnected ally) |
| `end-online.png` | Match end online: REMATCH and LEAVE |

## What was decided

- **Waiting for the others:** the Commit button grows from 124 to 184 px to the left (the free space beside the Queue) in 300 ms, ease-in-out; the Commit face and the waiting face cross-fade. Two lines: WAITING FOR PLAYERS (Rajdhani 700, 14 px, capitals) and "n / m committed" (IBM Plex Mono 12 px, soft text colour). n counts human Seats that have committed, m all human Seats; AI Seats commit at once and are not counted. Teal outline on the ink ground, no dashed border. With `prefers-reduced-motion` the button jumps. The Resolution starts when every human is in or the timer ends; then the button has the usual Resolution labels.
- **Commit while reconnecting:** planning stays possible; the button reads COMMIT QUEUED / "Sent when online" (same size and look as the waiting face) and the Commit is sent once the connection is back.
- **Server timer:** the same timer pill; the countdown is the server's absolute deadline minus server time (the clock offset is measured when the connection opens), rounded up to whole seconds. The client does not submit an empty plan at zero; the server ends the Round.
- **Seat markers:** a third row of the Hero panel (tap on a Hero, #409) for allies and for Visible enemies: glyph plus word, never colour alone. YOU (gold, four-tick glyph like the Own Hero ring), HUMAN (squad colour, person) with the name, AI (squad colour, chip), DISCONNECTED (amber, broken link) with the name, TAKEOVER (amber, chip with return arrows) with "AI plays for <name>". No marker on the board itself.
- **Connection bar:** full-width bar at the top edge, 28 px, like the Resolution bar; the pills move below it. RECONNECTING (amber, three pulsing dots): "You can keep planning. Your Commit is sent as soon as you are back." During a Resolution: "The Resolution plays on. The next Round needs the connection." BACK ONLINE (teal, 1.5 s, then it leaves): "Your Commit was sent." (or "You are connected again." without a Commit). CAN'T REACH THE SERVER (red, 44 px, shown when the host closes the connection for good): "Still trying. Your plan stays on this device until you are back." and a LEAVE button (32 px high).
- **Match end online:** the rows are REMATCH (big red pill, first row) and LEAVE (small row) instead of PLAY AGAIN and MENU, in the same pixel lettering and positions. The end screen does not show who is already back in the Lobby; the player sees that on pressing REMATCH.
- **Not designed here:** the Lobby, the Takeover notice when a Seat changes state, the pause of a Resolution during a lost connection (playback of received events does not pause).
