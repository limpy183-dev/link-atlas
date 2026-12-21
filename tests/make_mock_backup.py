"""Make a real-format backup of the Discord Server Backup app's built-in *fake* Discord server.

    python tests/make_mock_backup.py <output-folder> [path-to-Discord_Server_Backuper]

Uses the backup app's own exporter and mock server, so the files are exactly what the real app writes.
Never talks to real Discord and never touches the backup app's settings.
"""
import os
import shutil
import sys

OUT = os.path.abspath(sys.argv[1])
BK = os.path.abspath(sys.argv[2] if len(sys.argv) > 2 else os.path.join(os.path.dirname(__file__), "..", "..", "Discord_Server_Backuper"))
sys.path[:0] = [BK, os.path.join(BK, "tests")]
import mock_discord  # noqa: E402

MOCK = mock_discord.Mock().start()
shutil.rmtree(OUT, ignore_errors=True)
os.environ.update(DISCORD_API_BASE=MOCK.base + "/api/v10", DISCORD_CDN_BASE=MOCK.base + "/cdn",
                  DISCORD_MEDIA_BASE=MOCK.base + "/media", DISCORD_BOT_TOKEN=mock_discord.TOKEN,
                  DSB_DATA_DIR=os.path.join(OUT, "_data"))
import app  # noqa: E402
import core  # noqa: E402
import exporter  # noqa: E402

app.save_config({"root": os.path.join(OUT, "backups")})
dest = app.default_dest(MOCK.src, "Test Server")
job = core.Job("backup", "mock")
exporter.export_guild(core.Client(mock_discord.TOKEN, cancel=job.cancel, max_rps=2000), job, MOCK.src, dest)
print(dest)
