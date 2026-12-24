# Chinese–Polish Voice Interpreter and Speaking Tutor

**English** | [中文](README.zh-TW.md)

> A voice app that helps Mandarin speakers in Taiwan talk face to face with Polish partners, family and friends, and practise Polish between those talks.

## Demo Video

<!-- TODO: after uploading to YouTube, replace the line below with this one (replace both VIDEO_IDs and the length):
[![Watch the demo video (3 min)](https://img.youtube.com/vi/VIDEO_ID/hqdefault.jpg)](https://www.youtube.com/watch?v=VIDEO_ID)
-->
*The demo video will be added here.*

## Screenshots

| Translate mode: two people take turns | Chat mode: practise Polish with a grammar tip |
|---|---|
| ![Translate mode: a guest speaks Chinese and the host speaks Polish; each sentence is shown in the other language](images/translate.png) | ![Chat mode: the assistant answers in Polish with a Chinese meaning and corrects "jeden kawa"](images/chat.png) |

**A hard case.** The microphone hears a noise, not a person. The app adds no false sentence; it only says "I did not hear that clearly, please say it again" (剛才沒聽清楚，請再說一次).

![After a noise, the app asks the user to repeat and adds nothing to the conversation](images/noise.png)

## 1. The Problem and Who It Is For

| | |
|---|---|
| The situation | A Taiwanese person visits a Polish partner's family, or hosts Polish friends. They sit at the same table but share no strong common language. |
| Who uses it | Mandarin speakers in Taiwan with a Polish partner, family member or friend. They share one Mac on the table. |
| The problem today | Phone translators often need a tap, or a language change, for each turn. They also do not help you learn to say the sentence yourself. |
| My goal | Press Start once, then talk in turns and hear each translation about 2 seconds after the sentence ends. |
| Its strengths | It detects the language by itself, ignores noise, never answers in place of the other person, and also has a practice mode that corrects your Polish. |

## 2. What It Does

- **Translate**: speak Chinese and it speaks Polish; speak Polish and it speaks Chinese. No button between turns.
- **Chat**: talk with an AI partner that answers in simple Polish, shows the Chinese meaning, and remembers the last 12 turns.
- **Grammar tips**: when your Polish has a clear mistake, it shows the correct sentence and a short reason.
- **Both languages on screen**, with a replay button for each sentence.
- **Keeps going** when a school model is slow: it asks a backup model automatically.

## 3. How It Works

### System architecture

![System architecture](images/architecture.png)

The browser listens to the microphone, cuts the sound into sentences and sends each one to a small server on the same computer. The server calls three kinds of model at the school iAI service: `Asr` turns speech into text, `Furen-std` translates, and `Furen-max` chats and checks grammar. `Furen-large` is the backup. The browser then shows the result and reads it aloud with the Mac's built-in voices.

### Technologies and frameworks

| | What I used |
|---|---|
| Language | JavaScript (Node.js 22 or newer, and the browser) |
| Speech recognition | School iAI `Asr` (Whisper large-v3-turbo) |
| LLM | School iAI `Furen-std` (translation), `Furen-max` (chat and grammar), `Furen-large` (backup) |
| Speech output | Web Speech API with the macOS voices Zosia (Polish) and Meijia (Chinese) |
| User interface | A web page in plain HTML, CSS and JavaScript, with an AudioWorklet for the microphone |
| Other libraries | [opencc-js](https://github.com/nk2028/opencc-js) (Simplified → Taiwan Traditional Chinese) |
| Where it runs | A Mac, in Chrome; the models run on the school's servers |

### The hardest part

**The app said things nobody said.** There were two different causes:

1. **Whisper invents text from noise.** Breathing or typing became "Thanks for watching" or subtitle credits. I added three checks: a sound must have a human-like pitch, the text must not be a known subtitle phrase, and the model's confidence must not be too low.
2. **The LLM answered instead of translating.** "Who are you?" got the answer "I am an AI assistant". I now put each sentence inside `<speech>` tags and give the model examples in which a question is translated as a question. In a test of 22 tricky sentences, all were translated and none was answered.

**A model can also get stuck.** During testing `Furen-std` gave no answer for 15 seconds. Now, if a translation does not start in 3 seconds (6 seconds for chat), the server also asks the backup model, uses whichever answers first, and tries the stuck model last for the next two minutes.

## 4. Results

**These tests used synthetic (computer-made) voices. Tests with real speakers are still to be added.** <!-- TODO: test with real people, then replace this sentence with the result. -->

- **What works well**: in the last noise and speech test, 0 noises became text and all 30 speech samples were recognised. In a separate check, the grammar model corrected 5 of 5 wrong sentences and left 6 of 6 correct ones alone.
- **What does not work yet, and why**: a very short, quiet word such as "好" can be missed in a noisy room, because it looks like noise. Similar-sounding Chinese words can be misheard. The chat partner's Polish is sometimes unnatural. A TV or other people nearby can be translated too, because they are real voices.
- **Speed**: from the end of speech to the start of the spoken result, including the 0.8 s pause that ends a sentence: about 1.6–1.8 s for translation (4 sentences). Chat takes about 4 s (median of 12 sentences; the slowest took 10.3 s). It is slower when the school server is busy.
- **What I would add next**: a phone version, and translation while the person is still speaking.

## 5. How to Run It

You need a Mac, Chrome, [Node.js](https://nodejs.org) 22 or newer, and a key for the [school iAI service](https://www.iai.nkust.edu.tw/apply) (NKUST account).

1. Install the package: `npm install`
2. Copy `.env.example` to `.env` and put your own key after `IAI_API_KEY=`. **Never upload `.env`.**
3. Run `npm start`, open <http://localhost:5178> in Chrome, press **開始** (Start) and allow the microphone.

At the top, **翻譯** is Translate mode and **聊天** is Chat mode. If there is no Polish voice, add "Zosia" in the macOS spoken-content settings. Run the tests with `npm test`.

**Privacy**: your speech is sent to the school's servers. Tell the other person first, and do not say private information. The app itself saves no audio and no text.

## 6. AI Tools Used

- **Claude Code** (Anthropic): helped write and test the code, the architecture diagram, the screenshots and this README.

## 7. References and Credits

- **Paper**: [Robust Speech Recognition via Large-Scale Weak Supervision (Whisper)](https://arxiv.org/abs/2212.04356)
- **Documentation**: [Web Speech API](https://developer.mozilla.org/en-US/docs/Web/API/Web_Speech_API), [AudioWorklet](https://developer.mozilla.org/en-US/docs/Web/API/AudioWorklet)
- **Models and services**: [NKUST iAI](https://www.iai.nkust.edu.tw) `Asr`, `Furen-std`, `Furen-max`, `Furen-large`. The code also has an optional connection to [Soniox](https://soniox.com), which has not been tested with a real key.
- **Data**: all example conversations are made up.
- **Voices**: the voices in the screenshots and tests, and the app's own speech, are synthetic macOS voices (Zosia and Meijia).
- **Images**: screenshots of this app; the diagram was made with Claude Code.
- **Code from others**: [opencc-js](https://github.com/nk2028/opencc-js), used as a package.
