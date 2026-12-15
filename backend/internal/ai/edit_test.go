package ai

import "testing"

func TestParseEditRejectsUnsafeOrInvalidOperations(t *testing.T) {
	nodes := []EditNode{{ID: "root"}, {ID: "a", Parent: "root"}, {ID: "b", Parent: "a"}}
	for _, input := range []string{
		`{"operations":[{"op":"move","id":"a","parent":"b"}]}`,
		`{"operations":[{"op":"delete","id":"root"}]}`,
		`{"operations":[{"op":"rename","id":"elsewhere","title":"outside"}]}`,
		`{"operations":[{"op":"rename","id":"a","title":"https://example.com"}]}`,
		`{"operations":[{"op":"rename","id":"a","title":"good","code":"invalid"}]}`,
		`{"operations":[{"op":"delete","id":"a"},{"op":"rename","id":"b","title":"gone"}]}`,
		`{"operations":[{"op":"exec","id":"a"}]}`,
	} {
		if _, e := parseEdit([]byte(input), nodes); e == nil {
			t.Fatalf("accepted invalid output: %s", input)
		}
	}
	if _, e := parseEdit([]byte(`{"operations":[{"op":"add","parent":"a","ref":"@1","title":"计划"},{"op":"move","id":"b","parent":"@1"},{"op":"rename","id":"b","title":"下一步"}]}`), nodes); e != nil {
		t.Fatal(e)
	}
}

func TestReadOnlyEditNeverAcceptsOperations(t *testing.T) {
	nodes := []EditNode{{ID: "root"}}
	if p, e := parseEditMode([]byte(`{"reply":"Current canvas","operations":[]}`), nodes, false); e != nil || p.Reply == "" {
		t.Fatal(p, e)
	}
	if _, e := parseEditMode([]byte(`{"reply":"Current canvas","operations":[{"op":"rename","id":"root","title":"No"}]}`), nodes, false); e == nil {
		t.Fatal("read only accepted edits")
	}
}
