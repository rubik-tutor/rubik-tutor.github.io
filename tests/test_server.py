"""Integration tests for rubik.server: a real server on a free port, real HTTP.

Business logic is tested in test_api.py; here we only check the thin HTTP layer:
routing, status codes, content types, size limits and the list of site files.
"""

import json
import threading
import urllib.error
import urllib.request

import pytest

from rubik.cube import Cube
from rubik.server import MAX_BODY, make_server


@pytest.fixture(scope="module")
def base_url():
    server = make_server("127.0.0.1", 0)  # port 0: let the OS pick a free port
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()
    yield f"http://127.0.0.1:{server.server_port}"
    server.shutdown()
    server.server_close()


def get(url):
    with urllib.request.urlopen(url) as r:
        return r.status, r.headers.get("Content-Type"), r.read()


def post(url, data, raw=None):
    body = raw if raw is not None else json.dumps(data).encode()
    req = urllib.request.Request(url, data=body, headers={"Content-Type": "application/json"})
    try:
        with urllib.request.urlopen(req) as r:
            return r.status, json.loads(r.read())
    except urllib.error.HTTPError as e:
        return e.code, json.loads(e.read())


def test_index_page(base_url):
    status, ctype, body = get(base_url + "/")
    assert status == 200 and ctype.startswith("text/html") and body.startswith(b"<!DOCTYPE html>")


@pytest.mark.parametrize("name, ctype", [
    ("cube_model.js", "text/javascript"), ("renderer3d.js", "text/javascript"), ("app.js", "text/javascript"),
    ("app.css", "text/css"), ("engine/worker.js", "text/javascript"), ("engine/data.js", "text/javascript"),
    ("app.js?v=0123456789", "text/javascript"),  # the cache-busting version is ignored
])
def test_site_files_are_served(base_url, name, ctype):
    # Module workers require a JavaScript MIME type, or the browser refuses to run them.
    status, served_type, _ = get(f"{base_url}/static/{name}")
    assert status == 200 and served_type.startswith(ctype)


@pytest.mark.parametrize("path", ["/static/../server.py", "/static/secret.txt", "/static/engine/package.json", "/nope", "/api/nope"])
def test_unknown_paths_are_404(base_url, path):
    with pytest.raises(urllib.error.HTTPError) as info:
        get(base_url + path)
    assert info.value.code == 404


def test_model_endpoint(base_url):
    status, ctype, body = get(base_url + "/api/model")
    assert status == 200 and ctype.startswith("application/json")
    assert len(json.loads(body)["geometry"]) == 54


def test_state_endpoint(base_url):
    status, data = post(base_url + "/api/state", {"scramble": "R U"})
    assert status == 200 and data["valid"]
    assert data["facelets"] == Cube().apply("R U").facelets


def test_bad_input_is_400_with_a_message(base_url):
    status, data = post(base_url + "/api/state", {"scramble": "R Q"})
    assert status == 400 and "error" in data
    status, data = post(base_url + "/api/state", None, raw=b"not json")
    assert status == 400
    status, data = post(base_url + "/api/state", [1, 2])
    assert status == 400


def test_body_size_is_limited(base_url):
    status, _ = post(base_url + "/api/state", None, raw=b"{" + b" " * (MAX_BODY + 1) + b"}")
    assert status == 413
