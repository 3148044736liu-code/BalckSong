"""Download only Rongshanliao's forecast. Run outside the network-isolated app."""
import json
import os
import sys
from datetime import datetime, timezone
from pathlib import Path
from tempfile import NamedTemporaryFile
from urllib.request import urlopen

URL = "https://api.open-meteo.com/v1/forecast?latitude=20.02&longitude=110.15&hourly=temperature_2m,cloud_cover,precipitation_probability,visibility,wind_speed_10m,uv_index,weather_code&daily=sunrise,sunset&timezone=Asia%2FShanghai&forecast_days=2"


def update(target):
    with urlopen(URL, timeout=12) as response:
        data = json.loads(response.read(100000))
    if data["timezone"] != "Asia/Shanghai" or len(data["daily"]["sunset"]) != 2:
        raise ValueError("Invalid forecast period")
    series = data["hourly"]
    if not series["time"] or any(len(values) != len(series["time"]) for values in series.values()):
        raise ValueError("Incomplete hourly series")
    data["updated"] = datetime.now(timezone.utc).isoformat()
    with NamedTemporaryFile("w", dir=target.parent, delete=False) as tmp:
        json.dump(data, tmp, allow_nan=False)
    os.chmod(tmp.name, 0o644)
    os.replace(tmp.name, target)


if __name__ == "__main__":
    update(Path(sys.argv[1]))
