CARGO ?= cargo

.PHONY: help fmt fmt-check check test build release run clean verify

.DEFAULT_GOAL := help

help:
	@echo "rust-mermaid-studio - Cargo shortcuts"
	@echo "  make fmt        Format Rust source"
	@echo "  make fmt-check  Check formatting without changing files"
	@echo "  make check      Run cargo check"
	@echo "  make test       Run cargo test"
	@echo "  make build      Build debug binary"
	@echo "  make release    Build optimized binary"
	@echo "  make run        Run TinyUI Studio"
	@echo "  make verify     Run fmt-check, check, and test"
	@echo "  make clean      Remove Cargo build artifacts"

fmt:
	$(CARGO) fmt

fmt-check:
	$(CARGO) fmt -- --check

check:
	$(CARGO) check

test:
	$(CARGO) test

build:
	$(CARGO) build

release:
	$(CARGO) build --release

run:
	$(CARGO) run

verify: fmt-check check test

clean:
	$(CARGO) clean
