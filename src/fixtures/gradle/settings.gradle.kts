rootProject.name = "shop"

include("app")
include(
    ":libs:core",
)
// include("legacy")
includeBuild("build-logic")
