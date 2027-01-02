# studio: DAWG for whoever works without its windows

`npm run studio -- <command>` (in `client/`) opens a project in the real studio, without windows, plays it through the same render as an export, and measures with the same code as the Analysis view of the mixer (`src/lib/listening`). Made for remakes: a song is to sound like another one, and each round asks the same questions.

| Question | Command |
| --- | --- |
| How fast is it, where does bar 1 begin? | `grid ref.wav` |
| What is going on in these bars? | `look ref.wav --bars 17-20` (a picture) |
| Which notes are played? | `notes ref.wav --bars 17-20` |
| What is this drum made of, how late is it, does it ring? | `hits ref.wav --steps 4,12 --bars 17-24` |
| Does the bass glide, how fast does it die away? | `tone ref.wav --note A1 --at 17.0,19.0` |
| How does my project sound, channel by channel? | `render project.json --bars 17-20` |
| What is still different, and which channel do I have to touch? | `compare project.json ref.wav --bars 17-20` |

`compare` finds by ear which bars belong together and says so; look at that line first. A stem works as `<sound>` too, and is clearer for `hits` and `notes` than a whole mix. Everything also comes as data with `--json`.

- A project file is only read. The studio here reaches nothing but this computer: sounds of a project that lie on a server are missing, and it says which.
- WAV is read directly, other files need ffmpeg. Chrome is needed for `look`, `render` and for the picture of `compare` (`--no-picture` does without, when `<mine>` was rendered before).
- Something you want to know cannot be asked? Put it into `src/lib/listening`, with a test on a sound whose answer is known, and give it a command here. A script of your own beside the project helps once, and nobody after you.
