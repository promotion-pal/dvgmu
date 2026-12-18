import os
import resource
import sys

if os.getuid() == 0:
    os.setgroups([])
    os.setgid(65534)
    os.setuid(65534)

resource.setrlimit(resource.RLIMIT_CPU, (8, 9))
resource.setrlimit(resource.RLIMIT_AS, (512 << 20, 512 << 20))
resource.setrlimit(resource.RLIMIT_CORE, (0, 0))

def deny_network(event, args):
    if event.startswith("socket."):
        raise PermissionError("Network disabled during document rendering")


sys.addaudithook(deny_network)

from weasyprint import HTML


def deny_resource(url, *args, **kwargs):
    raise ValueError("Document resources are disabled")


html = HTML(string=sys.stdin.buffer.read().decode("utf-8"), url_fetcher=deny_resource)
document = html.render()
if not 1 <= len(document.pages) <= 32:
    sys.exit(1)
pdf = document.write_pdf()
if len(pdf) > 4 << 20:
    sys.exit(1)
sys.stdout.buffer.write(pdf)
