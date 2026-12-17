# Move a hand-run controller into Norn chat

Move one project at a time. Use its registered name or `project.json` path for `P`
and a UTF-8 Markdown file for `F`. Only one controller should be writing at a time.

1. **Write the hand-off.** Have the hand session check its working brief, resume
   notes and latest messages. Save these four headings on separate lines in `F`.
   Replace the examples with the actual work. Use `- none` for an empty list.

   ```markdown
   ## Open threads
   - Q-12: waiting for the owner's choice. See DEC-8 and RUN-41.
   ## Promises to the owner
   - Report the result by 16:00 local time today.
   ## Holds
   - Review lane: held until the report is checked.
   ## Next step
   - Check RUN-41's result against DEC-8.
   ```

2. **Confirm the standing orders.** For each order kept only in session memory,
   quote the owner's words and cite the source message (date and message ID or link).
   Have the owner confirm those words in chat and check that each order has an owner
   record. Put the record IDs in `F`. The hand-off itself is not owner authorization.
   Turn each timed promise into a reminder in chat. Check its due time and time zone.

3. **End the hand session.** Release each lane it holds with
   `norn lane release <name> --project P`. Update **Holds** in `F`. Stop that
   session's watchers, scripts and timers, then end the session. It makes no more writes.

4. **Check Settings.** Select the intended controller executor, chat model and effort.
   Set **Chat wakes per hour** above zero to enable wakes. Set **Chat raw shell and
   file edits** to the owner's choice (`off`, `ask` or `on`). Wait for any chat turn
   to finish. Stop the dashboard serving the chat so it releases the thread.

5. **Start the new segment** from a terminal:

   ```sh
   norn chat carry --project P --file F
   ```

   Wait for the first turn to finish. Restart the dashboard and open the same
   project's chat. Check that the controller called `norn_boot` and that the next
   step agrees with the records. If the first turn failed after a segment was
   created, inspect that segment before retrying: another carry starts another one.

6. **Check usage.** Run `norn usage --project P`. Look for the new chat row and
   no new hand-session row since the switch. Earlier hand sessions can still appear
   in the reporting window. If a new one appears, check for a watcher left running.
