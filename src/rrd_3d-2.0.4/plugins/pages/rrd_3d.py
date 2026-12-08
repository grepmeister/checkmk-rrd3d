#!/usr/bin/env python3
"""RRD 3D – Checkmk GUI page "RRD 3D".

Installed as ~/local/share/check_mk/web/plugins/pages/rrd_3d.py and served at

    /<site>/check_mk/rrd_three_d.py?host=<host>&service=<service>&metric=<metric>
                                   &period=day|week|month&count=<n>

(The page name may only contain a-z, "_" and "-": Checkmk's Apache config passes
only check_mk/[a-z_-]+.py to the GUI, so a name with digits (e.g. "rrd_3d.py") would
give a 404. That is why the page is "rrd_three_d" while everything else is "rrd_3d".)

Checkmk loads the files in local/share/check_mk/web/plugins/pages/ when the GUI
starts (run "omd reload apache" after a change). This page is a normal Checkmk
page: title bar, breadcrumb, page menu, sidebar and the user's theme (light or
dark) come from Checkmk. The page itself only writes the HTML skeleton; the
charts are drawn in the browser by rrd_3d.js (from local/share/check_mk/web/htdocs/),
which fetches the data from the Checkmk REST API with the user's GUI session.

Note: this uses Checkmk-internal GUI interfaces (page registry, header helpers),
which have no stable plug-in API yet. "Analyze configuration" therefore reports
the file as a plug-in using internal interfaces.
"""

# The file is executed inside the namespace of cmk.gui.utils.plugins, so all
# own names start with _rrd_3d to avoid clashing with names there.

from pathlib import Path as _rrd_3d_Path

import cmk.utils.paths as _rrd_3d_paths
from cmk.gui.breadcrumb import make_simple_page_breadcrumb as _rrd_3d_breadcrumb
from cmk.gui.htmllib.header import make_header as _rrd_3d_make_header
from cmk.gui.htmllib.html import html as _rrd_3d_html
from cmk.gui.pages import page_registry as _rrd_3d_page_registry
from cmk.gui.utils.html import HTML as _rrd_3d_HTML

# The internal GUI interfaces differ between Checkmk versions:
#   2.4:  mega_menu_registry, page_registry.register_page_handler(name, handler()),
#   2.5+: main_menu_registry, page_registry.register(PageEndpoint(name, handler(ctx))).
try:
    from cmk.gui.main_menu import main_menu_registry as _rrd_3d_main_menu_registry
except ImportError:  # Checkmk 2.4
    from cmk.gui.main_menu import mega_menu_registry as _rrd_3d_main_menu_registry

try:
    from cmk.gui.pages import PageEndpoint as _rrd_3d_PageEndpoint
except ImportError:  # Checkmk 2.4
    _rrd_3d_PageEndpoint = None

_RRD_3D_TITLE = "RRD 3D"

# Static files next to the page, served from local/share/check_mk/web/htdocs/
# at /<site>/check_mk/local/<file>.
_RRD_3D_PLOTLY = "plotly-4.1.1.min.js"
_RRD_3D_PLOTLY_SRI = "sha256-O24V1F27f8pb0glCkelh3cVHLNiHAJ5gCaVtq2aNch8="

# The page content. Element ids are used by rrd_3d.js; classes are styled in
# rrd_3d.css, everything inside <div id="rrd-3d"> so nothing leaks into Checkmk.
_RRD_3D_BODY = """
<div id="rrd-3d">
  <!-- 1. Choose host, service and metric -->
  <div class="group-body fields">
    <div class="field">
      <label for="host">Hostname</label>
      <div class="combo">
        <input id="host" type="text" placeholder="Start typing a host name…">
      </div>
      <div class="msg" id="host-msg"></div>
    </div>

    <div class="field">
      <label for="service">Service</label>
      <div class="combo">
        <input id="service" type="text" placeholder="Select a host first" disabled>
      </div>
      <div class="msg" id="service-msg"></div>
    </div>

    <div class="field">
      <label for="metric">Metric</label>
      <div class="combo">
        <input id="metric" type="text" placeholder="Select a service first" disabled>
      </div>
      <div class="msg" id="metric-msg"></div>
    </div>
  </div>

  <!-- 2. Data: summary line, ribbon switch and count, 3D fence, heatmap per ribbon,
          heat bar for all ribbons (hidden until a metric is chosen) -->
  <section id="data" hidden>
    <div class="group-header">
      <span id="data-summary"></span>
      <button type="button" class="rrd-3d-button" id="refresh">Refresh</button>
      <a href="#heatmap" id="jump-link" hidden>&darr; Jump to heatmap</a>
    </div>

    <div class="group-body controls">
      <span class="label">One ribbon per</span>
      <span class="switch" role="radiogroup" aria-label="One ribbon per">
        <button type="button" data-period="day" aria-pressed="true">Day</button>
        <button type="button" data-period="week" aria-pressed="false">Week</button>
        <button type="button" data-period="month" aria-pressed="false">Month</button>
      </span>

      <label for="count-value" id="count-label">Days to show</label>
      <input type="range" id="count-range" min="1" max="14" step="1" value="7"
             aria-label="Number of ribbons">
      <input type="number" id="count-value" min="1" max="14" step="1" value="7">
    </div>

    <div class="msg" id="data-msg"></div>
    <div id="fence" hidden></div>
    <div id="heatmap" hidden></div>
    <div id="heatbar" hidden></div>
  </section>
</div>
"""


def _rrd_3d_asset(name: str) -> str:
    """URL of a file in local htdocs, with its modification time as cache buster,
    so browsers pick up a new version right after an update."""
    path = _rrd_3d_Path(_rrd_3d_paths.local_web_dir) / "htdocs" / name
    try:
        version = int(path.stat().st_mtime)
    except OSError:
        version = 0
    return f"local/{name}?v={version}"


def _rrd_3d_page(ctx: object = None) -> None:
    # ctx (PageContext) is passed by Checkmk 2.5+ only; it is not needed here.
    breadcrumb = _rrd_3d_breadcrumb(_rrd_3d_main_menu_registry.menu_monitoring(), _RRD_3D_TITLE)
    _rrd_3d_make_header(_rrd_3d_html, _RRD_3D_TITLE, breadcrumb)

    _rrd_3d_html.stylesheet(_rrd_3d_asset("rrd_3d.css"))
    _rrd_3d_html.write_html(_rrd_3d_HTML.without_escaping(_RRD_3D_BODY))
    # Plotly first, then the page script (which needs Plotly). Plain <script> tags
    # at the end of the content run in order once the elements above exist.
    _rrd_3d_html.write_html(
        _rrd_3d_HTML.without_escaping(
            f'<script src="local/{_RRD_3D_PLOTLY}" integrity="{_RRD_3D_PLOTLY_SRI}"></script>\n'
            f'<script src="{_rrd_3d_asset("rrd_3d.js")}"></script>\n'
        )
    )

    _rrd_3d_html.footer()


if _rrd_3d_PageEndpoint is not None:  # Checkmk 2.5 and later
    _rrd_3d_page_registry.register(
        _rrd_3d_PageEndpoint("rrd_three_d", _rrd_3d_page)
    )
else:  # Checkmk 2.4
    _rrd_3d_page_registry.register_page_handler("rrd_three_d", _rrd_3d_page)
