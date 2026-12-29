#!/bin/sh
# Says which T3 Code this is made for, as compose.yaml has it. "version.sh image" gives the name of its environment image.
version=$(sed -n 's/.*T3_VERSION: *\([^ }]*\).*/\1/p' "$(dirname "$0")/../compose.yaml")
build=7 # goes up when apps/environment changes and T3 Code does not
[ "${1:-}" = image ] && echo "workspace-env:$version-$build" || echo "$version"
