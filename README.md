# RRD 3D - Checkmk knows when you'd better not go to the gym.

<p align="left"><img src="img/rrd3d.svg" alt="RRD metric in Checkmk"></p>

### TL;DR

IF you are not shy just run this at the site user prompt `OMD[mysite]:~$`

```bash
wget -c https://github.com/grepmeister/checkmk-rrd3d/raw/refs/heads/main/rrd_3d-2.0.4.mkp
mkp enable $( mkp add rrd_3d-2.0.4.mkp )
```

### Deep dive


My employer is generous enough to (partially) cover the cost of my gym membership.\
Unfortunately, the gym is often too crowded for my taste.\
There is an API that lets you query how full the gym is.

So I started monitoring it, with Checkmk of course.
<p align="left"><img src="img/00-rrd-metric.png" alt="RRD metric in Checkmk"></p>

But I wanted to visualize the seasonality better.

* How does it behave across hours of the day and day of the week?
* Is the morning better than the afternoon?
* Is Monday better than Wednesday?

Then I remembered that more than 15 years ago I worked with Riverbed Steelhead WAN acceleration appliances.\
Their dashboard had this nice 3D view that gave you a feel for the week's traffic pattern.

<p align="left"><img src="img/01-riverbed-dashboard-3d.png" alt="Riverbed dashboard 3D view"></p>

I wanted the same for Checkmk, and back then I built it with gnuplot.\
It looked roughly like this:

<p align="left"><img src="img/02-gnuplot.png" alt="gnuplot" width="430"></p>

Recently I picked up the topic again and came across https://plotly.com/examples/

I let claude to some coding for me and his is the result:

<p align="left"><img src="demo/rrd3d.02.gif" alt="RRD metric in Checkmk"></p>

<!-- 
<p align="left"><img src="img/04-checkmk-metric-robbons.png" alt="Checkmk metric ribbons"></p>
-->


I then asked the LLM Claude to marry Checkmk's autocompletion and metric endpoints with plotly.

Special thanks to Doctore74, who encouraged me to just let Claude do its thing.\
In other words: my ideas and instructions, but the code is 100% Claude's.

> [!WARNING]
> 100% VIBE coded by claude code.
> Works for me and looks good to me (LGTM) but use at your own risk.

Download [rrd_3d-2.0.4.mkp](./rrd_3d-2.0.4.mkp)   


Have fun!
Mimimi


<!-- 
## What is it?

A Checkmk page that shows one metric of a service as an interactive 3D fence chart (one ribbon per day, week or month),
a heatmap of the hourly mean per ribbon and a heat bar of the hourly mean over all ribbons, to spot quiet and busy hours.
Follows the light/dark Checkmk theme; SVG download of each chart.

Adds the action "RRD 3D" to the action menu of every service that has metrics.
The page is at /<site>/check_mk/rrd_three_d.py and can also be opened directly with
the URL parameters ?host=...&service=...&metric=...&period=day|week|month&count=...

Includes plotly.js 4.1.1 (MIT license, Plotly Technologies Inc.) and the third-party libraries bundled
in it under their own licenses (MIT, 3-Clause BSD); see htdocs/plotly-4.1.1.LICENSE.txt.

Note: the page and the action are legacy GUI plug-ins (plugins/pages, plugins/icons) using internal Checkmk interfaces; "Analyze configuration" lists them as a warning.


-->
