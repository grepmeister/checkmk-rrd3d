#!/usr/bin/env python3
# RRD 3D: adds a "RRD 3D" action to every service that has metrics.
#
# Install to ~/local/share/check_mk/web/plugins/icons/rrd_3d.py
# The page it links to is check_mk/rrd_three_d.py (plugins/pages/rrd_3d.py), the icon is
# ~/local/share/check_mk/web/htdocs/images/icons/rrd_3d.svg.
#
# Checkmk executes files in plugins/icons/ inside the namespace of cmk.gui.views,
# so `Icon` and `icon_and_action_registry` are available without importing them.
#
# Works with Checkmk 2.4 and 2.5+:
#   - 2.4: `Icon` is an abstract base class; the registry takes a subclass.
#   - 2.5+: `Icon` is a dataclass; the registry takes an instance with a render callback.

from urllib.parse import urlencode


def _rrd_3d_render(what, row, tags, custom_vars, *_args):
    # Only for services, and only if the service has performance data (= metrics).
    if what != "service" or not row.get("service_perf_data"):
        return None
    url = "rrd_three_d.py?" + urlencode(
        {"host": row["host_name"], "service": row["service_description"]}
    )
    # (icon, title, (url, target)); "_self" opens it in the content area, keeping the sidebar
    return "rrd_3d", "RRD 3D", (url, "_self")


if getattr(Icon, "__abstractmethods__", None):  # noqa: F821  Checkmk 2.4

    class Rrd3dIcon(Icon):  # noqa: F821
        @classmethod
        def ident(cls):
            return "rrd_3d"

        @classmethod
        def title(cls):
            return "RRD 3D"

        def service_columns(self):
            return ["perf_data"]

        def default_toplevel(self):
            return False  # shown in the service's action menu, not as its own icon

        def default_sort_index(self):
            return 25

        def render(self, what, row, tags, custom_vars):
            return _rrd_3d_render(what, row, tags, custom_vars)

    icon_and_action_registry.register(Rrd3dIcon)  # noqa: F821

else:  # Checkmk 2.5 and later
    icon_and_action_registry.register(  # noqa: F821  (provided by the plug-in loader)
        Icon(  # noqa: F821
            ident="rrd_3d",
            title="RRD 3D",
            service_columns=["perf_data"],
            render=_rrd_3d_render,
            sort_index=25,
            toplevel=False,  # shown in the service's action menu, not as its own icon
        )
    )
