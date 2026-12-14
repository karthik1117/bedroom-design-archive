# Publish the bedroom gallery

Run the commands from the root of the archive repository with the five project source folders beside it. The build reads those folders and writes only to the archive. Use the existing Python environment with Pillow.

```sh
git status --short --branch
git pull --ff-only origin main
../bedroom-kit/.venv/bin/python tools/build.py
../bedroom-kit/.venv/bin/python tools/verify.py
../bedroom-kit/.venv/bin/python tools/package_gallery.py downloads/bedroom-design-gallery.zip
```

Open `index.html` locally. Choose Designs, a round and an area, switch to the picture wall, open a design and step through its pictures with the arrows. After any change to `gallery.js` or `gallery.css`, raise the `?v=` number on both in `index.html` so browsers load the new files, and commit them with the page. The inventory’s `coverage` lists included source image paths by root as counts and gives the reasons and counts for excluded development assets. Its `counts` gives designs, numbered candidate attempts, images, reviewed designs and numerically scored designs by round and area. An image copied into two source folders has two inventory entries and can share one optimized public file.

Round folders are discovered on every build. For example, `Bedroom_Design_Studio_V2/phase2/renders/candidates/R13-TV-01/` may contain numbered attempt PNGs, design notes in `concept.md`, and `meta.json` with the round, area, name, theme, colours, structure, plain_or_mixed, best and summary. The filenames in `best` are relative to the concept folder. Independent reviews come from the project review directories. Keep group marks on the concept when a reviewer gives several pictures one mark. A new review format needs an explicit mapping in `tools/catalogue.py`. The fixture in the verifier exercises new-round discovery outside the project.

```sh
git add -A -- media archive-data.js inventory.json index.html collections.html
git diff --cached --stat | tail -1
git -c user.name="Bedroom Design Studio" -c user.email="" commit -m "Publish latest bedroom design round"
git push origin main

revision=$(git rev-parse HEAD)
for check in $(seq 1 60)
do
  build=$(gh api repos/karthik1117/bedroom-design-archive/pages/builds/latest --jq '.commit+" "+.status')
  case "$build" in
    "$revision built") break ;;
    "$revision errored") echo "Pages reported a build error" >&2; break ;;
  esac
  sleep 10
done
test "$build" = "$revision built" || exit 1
curl --fail --silent --show-error "https://karthik1117.github.io/bedroom-design-archive/archive-data.js?v=$revision" | shasum -a 256
shasum -a 256 archive-data.js
```

The two hashes must match. If deployment reports an error, inspect the Pages deployment in the repository’s Actions tab. The offline download on the site uses GitHub’s ZIP of the main branch. It includes the same data and media and opens directly from disk. The verified local ZIP in `downloads/` is ignored by Git, so the site carries a single copy of its media.
