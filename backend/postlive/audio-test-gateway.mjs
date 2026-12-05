import { spawn } from "node:child_process";
import { once } from "node:events";
import { readFile, writeFile } from "node:fs/promises";
import { createServer } from "node:net";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";

// The isolated proxy uses the project location and the deployed audio header allowlist.
export async function audioTestGateway(root, upstream) {
  const reservation = createServer();
  await new Promise((resolve) => reservation.listen(0, "127.0.0.1", resolve));
  const port = reservation.address().port;
  await new Promise((resolve) => reservation.close(resolve));
  const template = await readFile(new URL("../../services/postlive-worker/postlive.nginx.conf.example", import.meta.url), "utf8");
  const headers = ["Cookie", "Origin", "Sec-Fetch-Site", "X-Tide", "Content-Type", "X-Start-Ms", "X-Samples", "X-Uncertainty-Ms", "X-Sha256"];
  // Range and If-Range already come from the deployed Nginx template.
  const allowlist = headers.map((name) => "proxy_set_header " + name + " $http_" + name.toLowerCase().replaceAll("-", "_") + ";").join("\n");
  const location = template.replace("http://TIDE_BACKEND_UPSTREAM/postlive/;",
    upstream + "/postlive/;\nproxy_pass_request_headers off;\n" + allowlist);
  const config = join(root, "nginx.conf");
  await writeFile(config, [
    "pid nginx.pid;", "error_log stderr error;", "events {}", "http {",
    "access_log off; client_body_buffer_size 400k; proxy_buffering off;",
    "client_body_temp_path client_tmp; proxy_temp_path proxy_tmp; fastcgi_temp_path fastcgi_tmp;",
    "uwsgi_temp_path uwsgi_tmp; scgi_temp_path scgi_tmp;",
    "server { listen 127.0.0.1:" + port + ";", location,
    "location / { proxy_pass " + upstream + "; }", "} }",
  ].join("\n"));
  const child = spawn(process.env.TIDE_AUDIO_TEST_NGINX ?? "nginx",
    ["-p", root, "-e", "stderr", "-c", config, "-g", "daemon off; master_process off;"], { stdio: ["ignore", "ignore", "inherit"] });
  const stopped = once(child, "close");
  const stop = async () => { if (child.exitCode === null && !child.signalCode) child.kill("SIGQUIT"); await stopped; };
  const origin = "http://127.0.0.1:" + port;
  try {
    for (let i = 0; i < 60; i++) {
      if (child.exitCode !== null) throw Error("fixture nginx exit " + child.exitCode);
      try {
        const res = await fetch(origin + "/fixture-ready");
        if (res.status === 204) return { origin, stop };
      } catch { /* Wait for the private loopback listener. */ }
      await delay(50);
    }
    throw Error("fixture nginx did not start");
  } catch (error) {
    await stop();
    throw error;
  }
}
