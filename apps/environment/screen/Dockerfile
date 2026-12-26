# The same environment with a screen, for programs that are not made for the terminal. Tag it like the image it comes
# from, with "-screen" at the end.
ARG ENVIRONMENT
FROM ${ENVIRONMENT}
USER root
RUN apt-get update && apt-get install -y --no-install-recommends tigervnc-standalone-server openbox tint2 xdotool maim \
  x11-utils x11-xserver-utils x11-xkb-utils xdg-utils shared-mime-info librsvg2-common adwaita-icon-theme fonts-crosextra-carlito fonts-crosextra-caladea \
  && rm -r /var/lib/apt/lists/*
# Debian packages. Whatever appears here with a menu entry is offered to the assistant and to the person.
ARG PROGRAMS="chromium libreoffice-writer libreoffice-calc libreoffice-impress libreoffice-gtk3 drawing pcmanfm"
RUN apt-get update && apt-get install -y --no-install-recommends ${PROGRAMS} && rm -r /var/lib/apt/lists/*
COPY . /opt/screen/
RUN cd /opt/screen && npm install --omit=dev --no-save ws@8.23.4 && npm cache clean --force && sh setup.sh && rm setup.sh Dockerfile \
  && mkdir -p /tmp/.X11-unix && chmod 1777 /tmp/.X11-unix
USER node
CMD ["/opt/screen/start.sh"]
