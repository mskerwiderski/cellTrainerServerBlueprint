from blueprint import discovery

RID = "b963e751-8a8c-400a-ac36-fffe1e92786d"
URL = "https://mac.example.ts.net/"


def only(tool):
    return lambda name: f"/usr/bin/{name}" if name == tool else None


def test_txt_record():
    assert discovery.txt(RID, URL) == ["v=1", f"id={RID}", "url=https://mac.example.ts.net"]


def test_command_prefers_dns_sd():
    cmd = discovery.command("Blueprint on Mac", 8000, RID, URL, which=only("dns-sd"))
    assert cmd[:6] == ["dns-sd", "-R", "Blueprint on Mac", "_ctlive._tcp", "local", "8000"]
    assert cmd[6:] == discovery.txt(RID, URL)


def test_command_avahi():
    cmd = discovery.command("Blueprint", 8000, RID, URL, which=only("avahi-publish-service"))
    assert cmd[:4] == ["avahi-publish-service", "Blueprint", "_ctlive._tcp", "8000"]


def test_no_tool():
    lines = []
    assert discovery.announce("B", 8000, RID, URL, log=lines.append, which=lambda _: None) is None
    assert "not announced" in lines[0]


def test_http_url_is_announced_only_for_local_names():
    lines = []
    assert discovery.announce("B", 8000, RID, "http://mac.example.org:8000", log=lines.append,
                              which=only("dns-sd")) is None
    assert "https" in lines[0]
    assert discovery.valid_url("http://mac.local:8000")


def test_txt_record_with_tls_mode():
    assert discovery.txt(RID, "https://mac.local:8000", "pinned")[-1] == "tls=pinned"
    assert discovery.txt(RID, "http://mac.local:8000", "none")[-1] == "tls=none"
