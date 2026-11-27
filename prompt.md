Build a working Android prototype of "Vaanee". Vaanee is a default-dialer app like Truecaller that adds live voice translation inside normal phone calls between Indian languages. Tagline: every call, in your language.

Users:
- Small business owners closing deals, gig workers coordinating deliveries, and ordinary people calling family and friends.
- Speakers of any major Indian language, including Hindi, Tamil, Telugu, Malayalam, Kannada, Bengali, Marathi, Gujarati, Punjabi and Odia, plus Indian English. Accents vary by region, and people often mix languages (Hinglish, Tanglish).
- Mobile only. Design for a phone screen, with large touch targets and simple wording for low digital literacy.

How it works:
- The app can be set as the default dialer. It has a keypad, recents, contacts and a normal in-call screen.
- Calls go over the normal phone network (VoLTE). Only the text travels separately over mobile data.
- Both people must have Vaanee. Each phone transcribes only its own user's speech and translates it. The other person's phone shows the result. Nobody sees their own words, only the other person's translated words.
- Transcription uses the Whisper API, in short audio chunks of 2 to 3 seconds. Each transcript goes straight to a translation step, then to the other phone.
- No text-to-speech and no read-aloud. Captions only.

Voice flow, step by step:
1. User opens the dialer, picks a contact or types a number, and taps Call.
2. When the call connects, the app recognises the person on the other end, checks their saved default language, and sets up translation automatically. There are no setup screens during the call.
3. The normal in-call screen shows Mute, Speaker, Keypad and a  "Translate" toggle.
4. Switching Translate on opens a rectangular caption area on the same screen, not a pop-up. Switching it off hides the area, and the call carries on normally.
5. The user speaks in their own language. Their phone transcribes and translates it.
6. The other person's phone shows it as a new caption in the rectangle, in large readable type, in their default language.
7. Older captions scroll upward, so the full history of what the other person said stays available. The newest caption is always visible at the bottom.
8. If the other person doesn't have Vaanee, the call works as a normal call. The app shows a gentle "Invite to Vaanee" suggestion with a tap-to-send message.

When things go wrong:
- Slightly unclear speech: Show the caption in faded text with a small "unclear" tag.
- Heavy background noise:Show "Too noisy, please speak again" in the caption area. The speaker's phone shows the same prompt.
- Strong accent or low confidence:Never show a guess. Hold the text back and prompt the speaker to repeat slowly. The listener sees a small note: "Speaker is being asked to repeat."
- Mixed languages:Translate the whole sentence as one meaning. Keep names and brand words unchanged. For example, "Kal Zomato delivery ready hoga na?" keeps "Zomato" as it is.
- Misheard input: If a sentence fails twice in a row, show "Having trouble hearing. Try moving to a quieter place."
- Connection drops:Show a small "Reconnecting captions" status. The call itself is never interrupted.

Technical build :
- Flutter (Dart), targeting Android only. Register the app as a default dialer using the Android Telecom framework (InCallService and the dialer role) through a platform channel.
- Capture the user's microphone audio in 2 to 3 second chunks and send each to the Whisper API. Use the returned confidence to decide between normal, unclear and repeat states.
- Send each transcript to a translation API (an LLM or Indic translation model), then deliver the result to the other phone over a WebSocket relay server.
- Match the two phones by phone number and store each user's default language in a simple profile service.
- Include a  "Demo mode"  with scripted sample calls (Tamil to Hindi, Telugu to Malayalam, Bengali to English) showing a clear case, a noisy case, a low-confidence case and a code-mixed case.
- Keep the design clean, high-contrast and calm, with one primary action per screen.
