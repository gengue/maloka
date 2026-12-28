#!/bin/sh
# Settings of the programs, while the image is built.
set -eu
mkdir -p /etc/chromium/policies/managed /etc/chromium.d
# Chromium's own sandbox needs rights that the container does not give. The environment is what shuts it in.
cat > /etc/chromium.d/screen <<'X'
export CHROMIUM_FLAGS="$CHROMIUM_FLAGS --no-sandbox --test-type --no-first-run --password-store=basic ${HTTP_PROXY:+--proxy-server=http://platform:8091 --proxy-bypass-list=localhost;127.0.0.1}"
X
cat > /etc/chromium/policies/managed/screen.json <<'X'
{ "DownloadDirectory": "/home/node/work", "BrowserSignin": 0, "SyncDisabled": true, "MetricsReportingEnabled": false,
  "PasswordManagerEnabled": false, "DefaultBrowserSettingEnabled": false, "PromotionalTabsEnabled": false }
X
if [ -d /usr/lib/libreoffice/share/registry ]; then
  cat > /usr/lib/libreoffice/share/registry/screen.xcd <<'X'
<?xml version="1.0" encoding="UTF-8"?>
<oor:data xmlns:oor="http://openoffice.org/2001/registry" xmlns:xs="http://www.w3.org/2001/XMLSchema" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">
 <dependency file="main"/>
 <oor:component-data oor:name="Common" oor:package="org.openoffice.Office">
  <node oor:name="Misc"><prop oor:name="ShowTipOfTheDay"><value>false</value></prop><prop oor:name="FirstRun"><value>false</value></prop></node>
 </oor:component-data>
 <oor:component-data oor:name="Setup" oor:package="org.openoffice">
  <node oor:name="Product"><prop oor:name="ooSetupLastVersion"><value>99.0</value></prop><prop oor:name="LastTimeDonateShown"><value>9999999999</value></prop><prop oor:name="LastTimeGetInvolvedShown"><value>9999999999</value></prop></node>
 </oor:component-data>
 <oor:component-data oor:name="Paths" oor:package="org.openoffice.Office">
  <node oor:name="Paths"><node oor:name="Work" oor:op="fuse"><prop oor:name="WritePath"><value>file:///home/node/work</value></prop></node></node>
 </oor:component-data>
</oor:data>
X
fi
if [ -f /usr/share/glib-2.0/schemas/com.github.maoschanz.drawing.gschema.xml ]; then
  # Or it starts with a question about its manual.
  printf "[com.github.maoschanz.drawing]\nlast-version='%s'\n" "$(dpkg-query -W -f='${source:Upstream-Version}' drawing)" > /usr/share/glib-2.0/schemas/screen.gschema.override
  "/usr/lib/$(uname -m)-linux-gnu/glib-2.0/glib-compile-schemas" /usr/share/glib-2.0/schemas
fi
[ ! -f /etc/libreoffice/sofficerc ] || sed -i "s/^Logo=1/Logo=0/" /etc/libreoffice/sofficerc
# Large windows, and a bar at the bottom with the programs and what is open.
cat > openbox.xml <<'X'
<?xml version="1.0" encoding="UTF-8"?>
<openbox_config xmlns="http://openbox.org/3.4/rc">
  <theme><name>Clearlooks</name><titleLayout>LIMC</titleLayout></theme>
  <desktops><number>1</number></desktops>
  <mouse><context name="Titlebar"><mousebind button="Left" action="Drag"><action name="Move"/></mousebind>
      <mousebind button="Left" action="DoubleClick"><action name="ToggleMaximize"/></mousebind></context>
    <context name="Frame"><mousebind button="Left" action="Press"><action name="Focus"/><action name="Raise"/></mousebind></context>
    <context name="Client"><mousebind button="Left" action="Press"><action name="Focus"/><action name="Raise"/></mousebind></context>
    <context name="Close"><mousebind button="Left" action="Click"><action name="Close"/></mousebind></context>
    <context name="Iconify"><mousebind button="Left" action="Click"><action name="Iconify"/></mousebind></context>
    <context name="Maximize"><mousebind button="Left" action="Click"><action name="ToggleMaximize"/></mousebind></context></mouse>
  <applications><application type="normal"><maximized>yes</maximized><focus>yes</focus></application></applications>
</openbox_config>
X
{
  cat <<'X'
rounded = 0
border_width = 0
background_color = #22252b 100
border_color = #22252b 100
rounded = 4
border_width = 0
background_color = #3b4252 100
border_color = #3b4252 100
panel_items = LT
panel_size = 100% 36
panel_position = bottom center horizontal
panel_background_id = 1
panel_layer = top
strut_policy = follow_size
taskbar_mode = single_desktop
task_text = 1
task_icon = 1
task_centered = 0
task_maximum_size = 220 32
task_font = Liberation Sans 10
task_font_color = #ffffff 100
task_background_id = 1
task_active_background_id = 2
mouse_left = toggle_iconify
launcher_background_id = 1
launcher_padding = 6 2 6
launcher_icon_size = 26
launcher_icon_theme = Adwaita
startup_notifications = 0
X
  node screen.ts programs | while read -r file; do echo "launcher_item_app = $file"; done
} > tint2rc
