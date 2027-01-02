# studio: DAWG for whoever works without its windows

`npm run studio -- <command>` (in `client/`) opens a project in the real studio, without windows, plays it through the same render as an export, and reads the same meters that the plugins Spectrum, Spectrogram, Loudness, Stereo field and Scope show (`src/lib/listening/meters.js`, `public/worklets/meter`). Made for remakes: a song is to sound like another one, and each round asks the same questions.

| Question | Command |
| --- | --- |
| How fast is it, where does bar 1 begin? | `grid ref.wav` |
| What is going on in these bars? | `look ref.wav --bars 17-20` (a picture) |
| Which notes are played? | `notes ref.wav --bars 17-20` |
| How loud, how bright, how pressed, how wide, beside a song I like? | `meters project.json ref.wav --bars 17-20`, `--channel Bass` |
| What is this drum made of, how late is it, does it ring? | `hits ref.wav --steps 4,12 --bars 17-24` |
| Does the bass glide, how fast does it die away? | `tone ref.wav --note A1 --at 17.0,19.0` |
| How does my project sound, channel by channel? | `render project.json --bars 17-20` |
| What is still different, and which channel do I have to touch? | `compare project.json ref.wav --bars 17-20` |

`compare` finds by ear which bars belong together and says so; look at that line first. A stem works as `<sound>` too, and is clearer for `hits` and `notes` than a whole mix. Everything also comes as data with `--json`.

- No command gives a score, on purpose. A remake whose numbers came nearer has sounded worse (narrow EQs, sounds piled up). Read the meters as an engineer does, change one thing with a reason, and listen to both, equally loud.
- Opening a project also says which of its settings do nothing or are out of reach. A share from 0 to 1 where the dial counts to 100 kept five remakes in mono.
- `--channel "Muted Tom"` asks `notes`, `hits`, `tone` and `meters` about one channel of a folder that `render` or `compare` made.
- A project file is only read. The studio here reaches nothing but this computer: sounds of a project that lie on a server are missing, and it says which.
- WAV is read directly, other files need ffmpeg. Chrome is needed for `look`, `render` and for the picture of `compare` (`--no-picture` does without, when `<mine>` was rendered before).
- Something you want to know cannot be asked? Put it into `src/lib/listening`, with a test on a sound whose answer is known, and give it a command here. A script of your own beside the project helps once, and nobody after you.
